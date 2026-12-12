use napi::bindgen_prelude::*;
use napi_derive::napi;
use windows::{
    Security::Credentials::UI::{UserConsentVerificationResult, UserConsentVerifier},
    Win32::{
        Foundation::HWND,
        System::WinRT::{
            IUserConsentVerifierInterop, RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize,
        },
        UI::WindowsAndMessaging::GetWindowThreadProcessId,
    },
    core::{HSTRING, factory},
};
use windows_future::IAsyncOperation;

struct WindowsRuntime;

impl Drop for WindowsRuntime {
    fn drop(&mut self) {
        unsafe { RoUninitialize() };
    }
}

fn request(hwnd: usize, message: &str) -> windows::core::Result<Option<bool>> {
    let window = HWND(hwnd as *mut _);
    let mut process_id = 0;
    let thread_id = unsafe { GetWindowThreadProcessId(window, Some(&mut process_id)) };
    if thread_id == 0 || process_id != std::process::id() {
        return Ok(Some(false));
    }

    unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
    let _runtime = WindowsRuntime;
    let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
    let operation: IAsyncOperation<UserConsentVerificationResult> =
        unsafe { interop.RequestVerificationForWindowAsync(window, &HSTRING::from(message))? };
    Ok(match operation.join()? {
        UserConsentVerificationResult::Verified => Some(true),
        UserConsentVerificationResult::Canceled
        | UserConsentVerificationResult::RetriesExhausted => Some(false),
        _ => None,
    })
}

pub struct VerifyConsent {
    hwnd: usize,
    message: String,
}

impl Task for VerifyConsent {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<bool> {
        request(self.hwnd, &self.message)
            .ok()
            .flatten()
            .ok_or_else(|| Error::from_reason("Windows verification is unavailable"))
    }

    fn resolve(&mut self, _env: Env, verified: bool) -> Result<bool> {
        Ok(verified)
    }
}

#[napi]
pub fn verify_windows_consent(hwnd: Buffer, message: String) -> Result<AsyncTask<VerifyConsent>> {
    let encoded = hwnd
        .as_ref()
        .try_into()
        .map_err(|_| Error::from_reason("Invalid window handle"))?;
    if message.is_empty() || message.encode_utf16().count() > 256 {
        return Err(Error::from_reason("Invalid verification message"));
    }
    Ok(AsyncTask::new(VerifyConsent {
        hwnd: usize::from_le_bytes(encoded),
        message,
    }))
}
