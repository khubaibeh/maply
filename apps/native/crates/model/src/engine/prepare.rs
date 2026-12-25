use std::any::Any;
use std::time::Duration;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Keep {
    Session,
    #[default]
    Fresh,
}

pub trait Prepared: Any {
    fn base_generation(&self) -> u64;
    fn base_revision(&self) -> u64;
    fn keep(&self) -> Keep;
    fn done(&self) -> bool;
    fn step(&mut self, budget: Duration) -> bool;
    fn cancel(&mut self);
}
