use std::borrow::Cow;

use mappd_model::doc::PathData;

use crate::meta::Mode;
use crate::topology::{Patch, PathQuery, Topology};

#[derive(Clone, Debug, PartialEq)]
pub struct Repair<'a> {
    pub path: Cow<'a, PathData>,
    pub repaired: usize,
}

pub fn repair_modes(path: &PathData) -> Repair<'_> {
    let untouched = Repair {
        path: Cow::Borrowed(path),
        repaired: 0,
    };
    if !path.nodes.iter().any(|node| Mode::of(node.meta).linked()) {
        return untouched;
    }
    let topo = Topology::new(path);
    let mut patch = Patch::new(&topo);
    let mut repaired = 0;
    for node in topo.all_nodes() {
        let mode = topo.fitted_mode(node);
        if mode == topo.mode(node) {
            continue;
        }
        patch.set_mode(node, mode);
        repaired += 1;
    }
    if repaired == 0 {
        return untouched;
    }
    Repair {
        path: Cow::Owned(patch.build()),
        repaired,
    }
}
