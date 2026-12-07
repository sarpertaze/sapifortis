use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;

use adblock::{
    Engine,
    lists::{FilterSet, ParseOptions, RuleTypes},
    request::Request,
};
use napi::{Env, Error, Result, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
mod windows_attachment;
#[cfg(windows)]
mod windows_user;

const MAX_LIST_BYTES: usize = 1024 * 1024;
const MAX_URL_BYTES: usize = 32 * 1024;

#[napi]
pub struct FilterEngine {
    engine: Arc<Engine>,
}

pub struct CompileFilters {
    rules: Option<String>,
}

impl Task for CompileFilters {
    type Output = Arc<Engine>;
    type JsValue = FilterEngine;

    fn compute(&mut self) -> Result<Self::Output> {
        let rules = self
            .rules
            .take()
            .ok_or_else(|| Error::from_reason("Missing rules"))?;
        catch_unwind(AssertUnwindSafe(|| {
            let mut set = FilterSet::new(false);
            set.add_filter_list(
                rules,
                ParseOptions {
                    rule_types: RuleTypes::NetworkOnly,
                    ..ParseOptions::default()
                },
            );
            Arc::new(Engine::new_with_filter_set(set))
        }))
        .map_err(|_| Error::from_reason("Filter compilation failed"))
    }

    fn resolve(&mut self, _: Env, engine: Self::Output) -> Result<Self::JsValue> {
        Ok(FilterEngine { engine })
    }
}

#[napi]
pub fn compile_filters(rules: String) -> Result<AsyncTask<CompileFilters>> {
    if rules.trim().is_empty() || rules.len() > MAX_LIST_BYTES {
        return Err(Error::from_reason("Filter list size is invalid"));
    }
    Ok(AsyncTask::new(CompileFilters { rules: Some(rules) }))
}

pub struct CheckRequest {
    engine: Arc<Engine>,
    url: String,
    source: String,
    request_type: String,
    method: String,
}

impl Task for CheckRequest {
    type Output = bool;
    type JsValue = bool;

    fn compute(&mut self) -> Result<Self::Output> {
        catch_unwind(AssertUnwindSafe(|| {
            let request = Request::new(&self.url, &self.source, &self.request_type, &self.method);
            request.is_ok_and(|request| self.engine.check_network_request(&request).should_block())
        }))
        .map_err(|_| Error::from_reason("Filter request failed"))
    }

    fn resolve(&mut self, _: Env, matched: Self::Output) -> Result<Self::JsValue> {
        Ok(matched)
    }
}

#[napi]
impl FilterEngine {
    #[napi]
    pub fn should_block(
        &self,
        url: String,
        source: String,
        request_type: String,
        method: String,
    ) -> Result<AsyncTask<CheckRequest>> {
        if url.len() > MAX_URL_BYTES
            || source.len() > MAX_URL_BYTES
            || request_type.len() > 32
            || method.len() > 32
        {
            return Err(Error::from_reason(
                "Filter request exceeds the input limits",
            ));
        }
        Ok(AsyncTask::new(CheckRequest {
            engine: Arc::clone(&self.engine),
            url,
            source,
            request_type,
            method,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn applies_request_types_cross_site_rules_and_exceptions() {
        let mut compilation = CompileFilters {
            rules: Some(
                "||ads.example.test^$third-party,script\n@@||ads.example.test/permitted.js$script"
                    .into(),
            ),
        };
        let engine = compilation.compute().unwrap();
        let check = |url: &str, source: &str, request_type: &str| {
            CheckRequest {
                engine: Arc::clone(&engine),
                url: url.into(),
                source: source.into(),
                request_type: request_type.into(),
                method: "GET".into(),
            }
            .compute()
            .unwrap()
        };
        let source = "https://news.example.org";
        let script = "https://ads.example.test/advert.js";
        assert!(check(script, source, "script"));
        assert!(!check(script, source, "image"));
        assert!(!check(script, "https://ads.example.test/", "script"));
        assert!(!check(
            "https://ads.example.test/permitted.js",
            source,
            "script"
        ));
        assert!(!check(
            "https://ads.example.test.invalid/advert.js",
            source,
            "script"
        ));
    }
}
