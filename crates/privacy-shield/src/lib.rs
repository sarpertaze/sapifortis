use adblock::{Engine, lists::{FilterSet, ParseOptions}, request::Request};
use napi::bindgen_prelude::*;
use napi_derive::napi;

#[cfg(windows)]
mod windows_consent;

const MAX_RULE_BYTES: usize = 64 * 1024;
const MAX_RULES: usize = 512;
const MAX_URL_BYTES: usize = 8192;

#[napi]
pub struct FilterEngine {
    engine: Engine,
}

#[napi]
impl FilterEngine {
    #[napi(constructor)]
    pub fn new(rules: String) -> Result<Self> {
        if rules.len() > MAX_RULE_BYTES || rules.lines().count() > MAX_RULES {
            return Err(Error::from_reason("Privacy Shield rule input exceeds its limit"));
        }
        let mut set = FilterSet::new(false);
        set.add_filter_list(rules, ParseOptions::default());
        Ok(Self { engine: Engine::new_with_filter_set(set) })
    }

    #[napi]
    pub fn matches(&self, url: String, source: String, kind: String, method: String) -> bool {
        if url.len() > MAX_URL_BYTES || source.len() > MAX_URL_BYTES || kind.len() > 32 || method.len() > 12 {
            return false;
        }
        Request::new(&url, &source, &kind, &method)
            .is_ok_and(|request| self.engine.check_network_request(&request).should_block())
    }
}
