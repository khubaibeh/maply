use std::cmp::Ordering;
use std::rc::Rc;
use std::sync::Arc;

pub trait JsOrder {
    fn js_cmp(&self, other: &Self) -> Ordering;
}

impl JsOrder for str {
    fn js_cmp(&self, other: &Self) -> Ordering {
        self.encode_utf16().cmp(other.encode_utf16())
    }
}

impl JsOrder for String {
    fn js_cmp(&self, other: &Self) -> Ordering {
        self.as_str().js_cmp(other.as_str())
    }
}

impl<T: JsOrder + ?Sized> JsOrder for &T {
    fn js_cmp(&self, other: &Self) -> Ordering {
        (**self).js_cmp(*other)
    }
}

impl<T: JsOrder + ?Sized> JsOrder for Box<T> {
    fn js_cmp(&self, other: &Self) -> Ordering {
        (**self).js_cmp(other)
    }
}

impl<T: JsOrder + ?Sized> JsOrder for Rc<T> {
    fn js_cmp(&self, other: &Self) -> Ordering {
        (**self).js_cmp(other)
    }
}

impl<T: JsOrder + ?Sized> JsOrder for Arc<T> {
    fn js_cmp(&self, other: &Self) -> Ordering {
        (**self).js_cmp(other)
    }
}

macro_rules! numeric {
    ($($t:ty),*) => {
        $(impl JsOrder for $t {
            fn js_cmp(&self, other: &Self) -> Ordering {
                self.cmp(other)
            }
        })*
    };
}

numeric!(u8, u16, u32, u64, usize, i8, i16, i32, i64, isize);
