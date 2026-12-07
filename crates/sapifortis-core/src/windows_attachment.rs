use napi::{Env, Error, Result, Task, bindgen_prelude::{AsyncTask, Buffer}};
use napi_derive::napi;
use windows::{
    Win32::{
        Foundation::{HLOCAL, LocalFree},
        Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData},
        System::Com::{CLSCTX_ALL, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize},
        UI::Shell::{AttachmentServices, IAttachmentExecute},
    },
    core::{GUID, HSTRING, w},
};

struct Apartment;

impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

pub struct QuarantineDownload(String);

impl Task for QuarantineDownload {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<()> {
        let apply = || -> windows::core::Result<()> {
            // Drop the attachment service before releasing COM on this worker.
            unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
            let _apartment = Apartment;
            let attachment: IAttachmentExecute = unsafe { CoCreateInstance(&AttachmentServices, None, CLSCTX_ALL)? };
            let client = GUID::from_u128(0x3bd184bc_7ac2_4909_ab44_b2a4c59b334d);
            unsafe {
                attachment.SetClientGuid(&client)?;
                attachment.SetLocalPath(&HSTRING::from(&self.0))?;
                attachment.SetSource(w!("about:internet"))?;
                attachment.Save()?;
            }
            Ok(())
        };
        apply().map_err(|_| Error::from_reason("Windows Attachment Services declined the download."))
    }

    fn resolve(&mut self, _: Env, _: ()) -> Result<()> {
        Ok(())
    }
}

#[napi]
pub fn quarantine_download(path: String) -> Result<AsyncTask<QuarantineDownload>> {
    if path.len() > 2048 || path.contains('\0') || !std::path::Path::new(&path).is_absolute() {
        return Err(Error::from_reason("Invalid attachment path."));
    }
    Ok(AsyncTask::new(QuarantineDownload(path)))
}

pub struct ProtectDownloadSource {
    bytes: Vec<u8>,
    decrypt: bool,
}

impl Task for ProtectDownloadSource {
    type Output = Vec<u8>;
    type JsValue = Buffer;

    fn compute(&mut self) -> Result<Vec<u8>> {
        // Protect the recovery source directly with the Windows user account.
        // The checkpoint remains valid even if Chromium never flushes its preferences.
        let input = CRYPT_INTEGER_BLOB { cbData: self.bytes.len() as u32, pbData: self.bytes.as_mut_ptr() };
        let mut output = CRYPT_INTEGER_BLOB::default();
        let result = unsafe {
            if self.decrypt {
                CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output)
            } else {
                CryptProtectData(&input, w!("Sapifortis download recovery"), None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output)
            }
        };
        result.map_err(|_| Error::from_reason("Windows could not protect the saved download source."))?;
        if output.pbData.is_null() {
            return Err(Error::from_reason("Windows did not return a saved download source."));
        }
        let bytes = unsafe { std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
        unsafe { LocalFree(Some(HLOCAL(output.pbData.cast()))) };
        Ok(bytes)
    }

    fn resolve(&mut self, _: Env, bytes: Vec<u8>) -> Result<Buffer> {
        Ok(bytes.into())
    }
}

#[napi]
pub fn protect_download_source(bytes: Buffer, decrypt: bool) -> Result<AsyncTask<ProtectDownloadSource>> {
    let max = if decrypt { 4096 } else { 1024 };
    if bytes.is_empty() || bytes.len() > max {
        return Err(Error::from_reason("Invalid saved download source size."));
    }
    Ok(AsyncTask::new(ProtectDownloadSource { bytes: bytes.to_vec(), decrypt }))
}
