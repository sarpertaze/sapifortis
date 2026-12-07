use std::{ffi::c_void, ptr};

use napi::{Env, Error, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;

type Handle = *mut c_void;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateMemoryResourceNotification(notification_type: u32) -> Handle;
    fn QueryMemoryResourceNotification(notification: Handle, state: *mut i32) -> i32;
    fn CloseHandle(object: Handle) -> i32;
    fn GetDriveTypeW(root: *const u16) -> u32;
    fn GetFileAttributesW(path: *const u16) -> u32;
}

struct Notification(Handle);

impl Notification {
    fn open(kind: u32) -> Result<Self> {
        let handle = unsafe { CreateMemoryResourceNotification(kind) };
        if handle.is_null() {
            return Err(Error::from_reason("Windows memory notifications are unavailable"));
        }
        Ok(Self(handle))
    }

    fn signaled(&self) -> Option<bool> {
        let mut state = 0;
        let result = unsafe { QueryMemoryResourceNotification(self.0, &mut state) };
        (result != 0).then_some(state != 0)
    }
}

impl Drop for Notification {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

#[napi]
pub struct SystemMemoryNotifications {
    handles: Option<(Notification, Notification)>,
}

#[napi]
impl SystemMemoryNotifications {
    #[napi(constructor)]
    pub fn new() -> Result<Self> {
        Ok(Self {
            handles: Some((Notification::open(0)?, Notification::open(1)?)),
        })
    }

    // 0 represents the neutral range between the two Windows thresholds.
    #[napi]
    pub fn read(&self) -> i32 {
        let Some((low, high)) = &self.handles else {
            return -1;
        };
        match (low.signaled(), high.signaled()) {
            (Some(true), _) => 1,
            (Some(false), Some(true)) => 2,
            (Some(false), Some(false)) => 0,
            _ => -1,
        }
    }

    #[napi]
    pub fn close(&mut self) {
        self.handles = None;
    }
}

#[napi]
pub fn local_drive(root: String) -> bool {
    let root: Vec<u16> = root.encode_utf16().chain([0]).collect();
    // Removable, fixed, optical and RAM disks are local volumes.
    matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3 | 5 | 6)
}

#[napi]
pub fn ordinary_path_entry(path: String) -> bool {
    let path: Vec<u16> = path.encode_utf16().chain([0]).collect();
    let attributes = unsafe { GetFileAttributesW(path.as_ptr()) };
    attributes != u32::MAX && attributes & 0x400 == 0
}

#[repr(C)]
struct Guid(u32, u16, u16, [u8; 8]);

const NLM_SUFFIX: [u8; 8] = [0x8d, 0x69, 0x19, 0x9f, 0xdb, 0xa5, 0x72, 0x3b];
const NETWORK_LIST_MANAGER: Guid = Guid(0xdcb00c01, 0x570f, 0x4a9b, NLM_SUFFIX);
const NETWORK_COST_MANAGER: Guid = Guid(0xdcb00008, 0x570f, 0x4a9b, NLM_SUFFIX);

#[repr(C)]
struct CostManager {
    vtable: *const CostManagerVtable,
}

#[repr(C)]
struct CostManagerVtable {
    query_interface: unsafe extern "system" fn(*mut CostManager, *const Guid, *mut *mut c_void) -> i32,
    add_ref: unsafe extern "system" fn(*mut CostManager) -> u32,
    release: unsafe extern "system" fn(*mut CostManager) -> u32,
    get_cost: unsafe extern "system" fn(*mut CostManager, *mut u32, *const c_void) -> i32,
}

#[link(name = "ole32")]
unsafe extern "system" {
    fn CoInitializeEx(reserved: *mut c_void, flags: u32) -> i32;
    fn CoUninitialize();
    fn CoCreateInstance(
        class: *const Guid,
        outer: *mut c_void,
        context: u32,
        interface: *const Guid,
        result: *mut *mut c_void,
    ) -> i32;
}

pub struct NetworkCost;

impl Task for NetworkCost {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<bool> {
        // Own the COM apartment on this libuv worker for the duration of the query.
        unsafe {
            if CoInitializeEx(ptr::null_mut(), 0) < 0 {
                return Ok(false);
            }
            let mut manager = ptr::null_mut();
            let created = CoCreateInstance(
                &NETWORK_LIST_MANAGER,
                ptr::null_mut(),
                1,
                &NETWORK_COST_MANAGER,
                &mut manager,
            );
            let unrestricted = if created >= 0 && !manager.is_null() {
                let manager = manager.cast::<CostManager>();
                let methods = &*(*manager).vtable;
                let mut cost = 0;
                let result = (methods.get_cost)(manager, &mut cost, ptr::null());
                (methods.release)(manager);
                result >= 0 && cost == 1
            } else {
                false
            };
            CoUninitialize();
            Ok(unrestricted)
        }
    }

    fn resolve(&mut self, _: Env, unrestricted: bool) -> Result<bool> {
        Ok(unrestricted)
    }
}

#[napi]
pub fn unrestricted_network() -> AsyncTask<NetworkCost> {
    AsyncTask::new(NetworkCost)
}
