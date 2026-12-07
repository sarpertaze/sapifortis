use std::{
    thread,
    time::{Duration, Instant},
};

use napi::{
    Env, Error, Result, Task,
    bindgen_prelude::{AsyncTask, Buffer},
};
use napi_derive::napi;
use windows::{
    Security::Credentials::UI::{
        UserConsentVerificationResult, UserConsentVerifier, UserConsentVerifierAvailability,
    },
    Win32::{
        Foundation::HWND,
        System::{
            RemoteDesktop::{
                ProcessIdToSessionId, WTS_SESSIONSTATE_LOCK, WTS_SESSIONSTATE_UNLOCK, WTSActive,
                WTSFreeMemory, WTSINFOEXW, WTSQuerySessionInformationW, WTSSessionInfoEx,
            },
            Shutdown::LockWorkStation,
            WinRT::{
                IUserConsentVerifierInterop, RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize,
            },
        },
        UI::WindowsAndMessaging::{GetWindowThreadProcessId, IsWindow, IsWindowVisible},
    },
    core::{HSTRING, PWSTR, factory},
};
use windows_future::IAsyncOperation;

struct Apartment;

impl Apartment {
    fn open() -> windows::core::Result<Self> {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED)? };
        Ok(Self)
    }
}

impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { RoUninitialize() }
    }
}

fn owner_window(handle: usize) -> Option<HWND> {
    let window = HWND(handle as *mut _);
    let mut pid = 0;
    let valid = unsafe {
        IsWindow(Some(window)).as_bool()
            && IsWindowVisible(window).as_bool()
            && GetWindowThreadProcessId(window, Some(&mut pid)) != 0
    };
    (valid && pid == std::process::id()).then_some(window)
}

fn read_handle(hwnd: Buffer) -> Result<usize> {
    let bytes: [u8; std::mem::size_of::<usize>()] = hwnd
        .as_ref()
        .try_into()
        .map_err(|_| Error::from_reason("Invalid window handle"))?;
    let handle = usize::from_le_bytes(bytes);
    if handle == 0 {
        return Err(Error::from_reason("Invalid window handle"));
    }
    Ok(handle)
}

pub struct Verification {
    handle: usize,
    message: String,
}

impl Verification {
    fn request(&self) -> windows::core::Result<&'static str> {
        let _apartment = Apartment::open()?;
        let Some(window) = owner_window(self.handle) else {
            return Ok("unavailable");
        };
        if UserConsentVerifier::CheckAvailabilityAsync()?.join()?
            != UserConsentVerifierAvailability::Available
        {
            return Ok("unavailable");
        }
        let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
        let pending: IAsyncOperation<UserConsentVerificationResult> = unsafe {
            interop.RequestVerificationForWindowAsync(window, &HSTRING::from(&self.message))?
        };
        Ok(match pending.join()? {
            UserConsentVerificationResult::Verified => "verified",
            UserConsentVerificationResult::Canceled
            | UserConsentVerificationResult::RetriesExhausted => "denied",
            _ => "unavailable",
        })
    }
}

impl Task for Verification {
    type Output = &'static str;
    type JsValue = String;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(self.request().unwrap_or("unavailable"))
    }

    fn resolve(&mut self, _: Env, result: Self::Output) -> Result<String> {
        Ok(result.into())
    }
}

#[napi]
pub fn verify_windows_user(hwnd: Buffer, message: String) -> Result<AsyncTask<Verification>> {
    let handle = read_handle(hwnd)?;
    if message.is_empty() || message.len() > 512 {
        return Err(Error::from_reason("Invalid verification request"));
    }
    Ok(AsyncTask::new(Verification { handle, message }))
}

#[derive(Clone, Copy)]
struct SessionState {
    locked: bool,
    active: bool,
    logon: i64,
}

fn current_session() -> Option<u32> {
    let mut session = 0;
    unsafe { ProcessIdToSessionId(std::process::id(), &mut session).ok()? };
    (session > 0).then_some(session)
}

fn session_state(session: u32) -> Option<SessionState> {
    let mut buffer = PWSTR::null();
    let mut bytes = 0u32;
    unsafe {
        WTSQuerySessionInformationW(None, session, WTSSessionInfoEx, &mut buffer, &mut bytes)
            .ok()?;
        if buffer.is_null() {
            return None;
        }
        let value = if (bytes as usize) >= std::mem::size_of::<WTSINFOEXW>() {
            let information = &*buffer.0.cast::<WTSINFOEXW>();
            if information.Level == 1 {
                let data = &information.Data.WTSInfoExLevel1;
                let flags = data.SessionFlags as u32;
                if data.SessionId == session
                    && data.LogonTime > 0
                    && matches!(flags, WTS_SESSIONSTATE_LOCK | WTS_SESSIONSTATE_UNLOCK)
                {
                    Some(SessionState {
                        locked: flags == WTS_SESSIONSTATE_LOCK,
                        active: data.SessionState == WTSActive,
                        logon: data.LogonTime,
                    })
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        };
        WTSFreeMemory(buffer.0.cast());
        value
    }
}

#[napi]
pub fn windows_lock_verification_available(hwnd: Buffer) -> Result<bool> {
    let handle = read_handle(hwnd)?;
    Ok(owner_window(handle).is_some()
        && current_session()
            .and_then(session_state)
            .is_some_and(|state| state.active && !state.locked))
}

pub struct LockVerification {
    handle: usize,
}

impl LockVerification {
    fn request(&self) -> &'static str {
        if owner_window(self.handle).is_none() {
            return "unavailable";
        }
        let Some(session) = current_session() else {
            return "unavailable";
        };
        let Some(original) = session_state(session).filter(|state| state.active && !state.locked)
        else {
            return "unavailable";
        };
        if unsafe { LockWorkStation() }.is_err() {
            return "unavailable";
        }
        let start = Instant::now();
        let mut observed_lock = false;
        while start.elapsed() < Duration::from_secs(120) {
            if let Some(state) = session_state(session) {
                if state.logon != original.logon {
                    return "denied";
                }
                if state.locked {
                    observed_lock = true;
                } else if observed_lock && state.active {
                    return if owner_window(self.handle).is_some() {
                        "verified"
                    } else {
                        "denied"
                    };
                }
            }
            if !observed_lock && start.elapsed() >= Duration::from_secs(8) {
                return "unavailable";
            }
            thread::sleep(Duration::from_millis(200));
        }
        "denied"
    }
}

impl Task for LockVerification {
    type Output = &'static str;
    type JsValue = String;

    fn compute(&mut self) -> Result<Self::Output> {
        Ok(self.request())
    }

    fn resolve(&mut self, _: Env, result: Self::Output) -> Result<String> {
        Ok(result.into())
    }
}

#[napi]
pub fn verify_windows_unlock(hwnd: Buffer) -> Result<AsyncTask<LockVerification>> {
    Ok(AsyncTask::new(LockVerification {
        handle: read_handle(hwnd)?,
    }))
}
