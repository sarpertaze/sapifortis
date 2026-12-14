use std::{ffi::c_void, ptr::null_mut};
use windows::{
    Win32::{
        Foundation::{CloseHandle, ERROR_CANCELLED, HANDLE, HWND, LUID},
        Security::{
            AllocateLocallyUniqueId,
            Authentication::Identity::{
                LSA_STRING, LsaConnectUntrusted, LsaDeregisterLogonProcess, LsaFreeReturnBuffer,
                LsaLogonUser, SECURITY_LOGON_TYPE,
            },
            Credentials::{
                CREDUI_INFOW, CREDUIWIN_ENUMERATE_CURRENT_USER, CREDUIWIN_FLAGS,
                CredUIPromptForWindowsCredentialsW,
            },
            EqualSid, GetTokenInformation, QUOTA_LIMITS, TOKEN_QUERY, TOKEN_SOURCE, TOKEN_USER,
            TokenUser,
        },
        System::{
            Com::CoTaskMemFree,
            Threading::{GetCurrentProcess, OpenProcessToken},
        },
    },
    core::{PCWSTR, PSTR, w},
};

// The provider output goes directly to Windows LSA. Never unpack it or send it to JavaScript.
#[derive(Default)]
struct Packed {
    data: *mut c_void,
    len: u32,
}
impl Drop for Packed {
    fn drop(&mut self) {
        if !self.data.is_null() {
            unsafe {
                for i in 0..self.len as usize {
                    self.data.cast::<u8>().add(i).write_volatile(0);
                }
                CoTaskMemFree(Some(self.data));
            }
        }
    }
}

#[derive(Default)]
struct Token(HANDLE);
impl Drop for Token {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            let _ = unsafe { CloseHandle(self.0) };
        }
    }
}

#[repr(C)]
#[derive(Default)]
struct UserInfo {
    user: TOKEN_USER,
    sid_storage: [u64; 12],
}
fn user(token: HANDLE, info: &mut UserInfo) -> windows::core::Result<()> {
    let mut len = 0;
    unsafe {
        GetTokenInformation(
            token,
            TokenUser,
            Some(std::ptr::from_mut(info).cast()),
            size_of::<UserInfo>() as u32,
            &mut len,
        )
    }
}

fn matches_owner(token: HANDLE) -> windows::core::Result<bool> {
    let mut owner = Token::default();
    unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut owner.0)? };
    let mut expected = UserInfo::default();
    let mut actual = UserInfo::default();
    user(owner.0, &mut expected)?;
    user(token, &mut actual)?;
    Ok(unsafe { EqualSid(expected.user.User.Sid, actual.user.User.Sid) }.is_ok())
}

// Keep the OS prompt on the browser's desktop, owned by hwndParent.
const ACCOUNT_PROMPT: CREDUIWIN_FLAGS = CREDUIWIN_ENUMERATE_CURRENT_USER;

pub(super) fn confirm(window: HWND, message: &str) -> windows::core::Result<Option<bool>> {
    let text: Vec<u16> = message.encode_utf16().chain([0]).collect();
    let info = CREDUI_INFOW {
        cbSize: size_of::<CREDUI_INFOW>() as u32,
        hwndParent: window,
        pszMessageText: PCWSTR(text.as_ptr()),
        pszCaptionText: w!("Sapifortis"),
        ..Default::default()
    };
    let mut package = 0;
    let mut packed = Packed::default();
    let result = unsafe {
        CredUIPromptForWindowsCredentialsW(
            Some(&info),
            0,
            &mut package,
            None,
            0,
            &mut packed.data,
            &mut packed.len,
            None,
            ACCOUNT_PROMPT,
        )
    };
    if result == ERROR_CANCELLED.0 {
        return Ok(Some(false));
    }
    if result != 0 || packed.data.is_null() || packed.len == 0 {
        return Ok(None);
    }

    let mut name = *b"Sapifortis\0";
    let origin = LSA_STRING {
        Length: 10,
        MaximumLength: 11,
        Buffer: PSTR(name.as_mut_ptr()),
    };
    let mut source = TOKEN_SOURCE {
        SourceName: (*b"Sapifort").map(|c| c as i8),
        ..Default::default()
    };
    unsafe { AllocateLocallyUniqueId(&mut source.SourceIdentifier)? };
    let mut lsa = HANDLE::default();
    unsafe { LsaConnectUntrusted(&mut lsa).ok()? };
    let mut profile = null_mut();
    let mut profile_len = 0;
    let mut logon_id = LUID::default();
    let mut token = Token::default();
    let mut quotas = QUOTA_LIMITS::default();
    let mut substatus = 0;
    let status = unsafe {
        LsaLogonUser(
            lsa,
            &origin,
            SECURITY_LOGON_TYPE::Interactive,
            package,
            packed.data,
            packed.len,
            None,
            &source,
            &mut profile,
            &mut profile_len,
            &mut logon_id,
            &mut token.0,
            &mut quotas,
            &mut substatus,
        )
    };
    drop(packed);
    unsafe {
        if !profile.is_null() {
            let _ = LsaFreeReturnBuffer(profile);
        }
        let _ = LsaDeregisterLogonProcess(lsa);
    }
    status.ok()?;
    if token.0.is_invalid() || !matches_owner(token.0)? {
        return Ok(None);
    }
    Ok(Some(true))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn account_prompt_stays_on_the_current_desktop() {
        use windows::Win32::Security::Credentials::CREDUIWIN_SECURE_PROMPT;
        assert_eq!(ACCOUNT_PROMPT.0 & CREDUIWIN_SECURE_PROMPT.0, 0);
        assert_eq!(ACCOUNT_PROMPT.0, CREDUIWIN_ENUMERATE_CURRENT_USER.0);
    }
    #[test]
    fn owner_comparison_checks_a_real_token_and_rejects_an_invalid_handle() {
        let mut current = Token::default();
        unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut current.0).unwrap() };
        assert!(matches_owner(current.0).unwrap());
        assert!(matches_owner(HANDLE::default()).is_err());
    }
}
