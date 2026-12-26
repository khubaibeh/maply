use std::collections::HashSet;

use mappd_model::engine::Engine;
use mappd_names::names::{ElementKind, NamePass};

pub struct Namer {
    pass: NamePass<HashSet<String>>,
}

impl Namer {
    pub fn new(engine: &dyn Engine) -> Namer {
        let mut taken = HashSet::new();
        engine.paint_order(&mut |element| {
            taken.insert(element.shape.base().name.clone());
        });
        Namer {
            pass: NamePass::new(taken),
        }
    }

    pub fn take(&mut self, kind: ElementKind) -> String {
        self.pass.take(&kind.default_name())
    }
}
