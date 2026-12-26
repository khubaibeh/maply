use kurbo::Affine;
use mappd_raster::Variant;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Plan {
    #[default]
    None,
    All,
    Lift,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TransformPreview {
    pub matrix: Affine,
    pub copy: bool,
    pub moves: bool,
}

impl TransformPreview {
    pub fn of(matrix: Affine, copy: bool) -> TransformPreview {
        let [a, b, c, d, _, _] = matrix.as_coeffs();
        TransformPreview {
            matrix,
            copy,
            moves: a == 1.0 && b == 0.0 && c == 0.0 && d == 1.0,
        }
    }

    fn offset(&self) -> (f64, f64) {
        let [.., e, f] = self.matrix.as_coeffs();
        (e, f)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hold {
    pub dx: f64,
    pub dy: f64,
    pub plan: Plan,
    pub variant: Variant,
    pub revision: u64,
    pub live: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CoverFrom {
    Live,
    Held,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Composition {
    Alone,
    Live {
        matrix: Option<Affine>,
    },
    Moved {
        dx: f64,
        dy: f64,
    },
    LiftLive {
        matrix: Option<Affine>,
    },
    LiftLayer {
        offset: Affine,
    },
    Layer {
        offset: Affine,
    },
    LiftEdited,
    LiftTiles,
    Cover {
        from: CoverFrom,
        keep: bool,
        matrix: Option<Affine>,
    },
    TilesLive {
        matrix: Affine,
    },
    Tiles,
}

pub struct ComposeInput<'a> {
    pub plan: Plan,
    pub lift_variant: Variant,
    pub lift_has_edited: bool,
    pub transform: Option<TransformPreview>,
    pub hold: Option<Hold>,
    pub live: bool,
    pub edited: bool,
    pub layer: Option<Variant>,
    pub cover: Option<Variant>,
    pub edits_alone: &'a dyn Fn() -> bool,
    pub lift_ready: &'a dyn Fn() -> bool,
}

pub fn layer_offset(transform: Option<TransformPreview>, hold: Option<Hold>) -> Option<Affine> {
    match (transform, hold) {
        (Some(t), _) if t.moves => Some(t.matrix),
        (_, Some(h)) if !h.live => Some(Affine::translate((h.dx, h.dy))),
        _ => None,
    }
}

fn lift_wanted(input: &ComposeInput) -> bool {
    input
        .transform
        .is_some_and(|t| !t.copy && (input.live || t.moves))
        || input.hold.is_some_and(|h| h.plan == Plan::Lift)
        || (input.edited && input.lift_has_edited)
}

fn choose_lift(input: &ComposeInput) -> Composition {
    let offset = layer_offset(input.transform, input.hold);
    if input.live && input.hold.is_none_or(|h| h.live) {
        return Composition::LiftLive {
            matrix: input.transform.map(|t| t.matrix),
        };
    }
    if let Some(offset) = offset
        && input.layer == Some(input.lift_variant)
        && !input.edited
    {
        return Composition::LiftLayer { offset };
    }
    if input.edited && input.transform.is_none() && input.hold.is_none() {
        return Composition::LiftEdited;
    }
    Composition::LiftTiles
}

fn choose_cover(input: &ComposeInput) -> Option<Composition> {
    if let Some(t) = input.transform
        && !t.copy
        && input.hold.is_none()
    {
        return Some(Composition::Cover {
            from: CoverFrom::Live,
            keep: true,
            matrix: Some(t.matrix),
        });
    }
    if input.transform.is_none()
        && input.hold.is_some_and(|h| h.live && h.plan == Plan::Lift)
        && input.cover == Some(input.lift_variant)
    {
        return Some(Composition::Cover {
            from: CoverFrom::Held,
            keep: false,
            matrix: None,
        });
    }
    None
}

pub fn choose_composition(input: &ComposeInput) -> Composition {
    let transform = input.transform;
    let hold = input.hold;
    if transform.is_none() && hold.is_none() && (input.edits_alone)() {
        return Composition::Alone;
    }
    if hold.is_some_and(|h| h.live && h.plan == Plan::All) && input.live {
        return Composition::Live { matrix: None };
    }
    if input.plan == Plan::All {
        if let Some(t) = transform
            && t.moves
            && !t.copy
        {
            let (dx, dy) = t.offset();
            return Composition::Moved { dx, dy };
        }
        if let Some(h) = hold
            && h.plan == Plan::All
            && !h.live
        {
            let (dx, dy) = transform.map_or((h.dx, h.dy), |t| t.offset());
            return Composition::Moved { dx, dy };
        }
        if let Some(t) = transform
            && !t.copy
            && input.live
        {
            return Composition::Live {
                matrix: Some(t.matrix),
            };
        }
    }
    let lifting = input.plan == Plan::Lift && input.lift_variant != Variant::BASE;
    if lifting && lift_wanted(input) && (input.lift_ready)() {
        return choose_lift(input);
    }
    if lifting
        && !input.edited
        && input.live
        && let Some(covered) = choose_cover(input)
    {
        return covered;
    }
    if let Some(t) = transform
        && t.copy
    {
        if input.live {
            return Composition::TilesLive { matrix: t.matrix };
        }
        if t.moves && input.layer == Some(input.lift_variant) {
            return Composition::Layer { offset: t.matrix };
        }
    }
    Composition::Tiles
}
