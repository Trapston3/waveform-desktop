pub mod autoeq;
pub mod dsp;
pub mod onnx_engine;
pub mod scanner;
pub mod decoder;
pub mod output;
pub mod wasapi_exclusive;
pub mod mixer;
pub mod vocal_live;
pub mod loudness;
pub mod sabr;
pub mod probe;
pub mod engine;

pub fn native_core_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
