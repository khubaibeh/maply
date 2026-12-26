pub mod color;
pub mod commit;
pub mod picker;
mod view;

use mappd_model::doc::ElementId;
use mappd_model::engine::{
    Action, AlignTo, Engine, EngineMode, Field, FieldValue, Patch, PointEdit, PointFlag, Reorder,
    Scalar, SelectionInfo,
};
use mappd_ui::field::{FieldEvent, FieldState};
use rune::Tx;

use crate::shell::{App, Screen};
use commit::{ColorTarget, Target, color_key, commit, paint_action, scrub_key};
use picker::{Emit, Picker, PickerProps};

pub use view::view;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Request {
    Continue,
    Row(usize),
    AssignKeys,
    ReplaceImage(ElementId),
    CropImage(ElementId),
}

#[derive(Default)]
struct Fields {
    x: FieldState,
    y: FieldState,
    width: FieldState,
    height: FieldState,
    name: FieldState,
    fill: FieldState,
    stroke: FieldState,
    stroke_width: FieldState,
    text: FieldState,
    font_size: FieldState,
    canvas_width: FieldState,
    canvas_height: FieldState,
    canvas_color: FieldState,
    point_x: FieldState,
    point_y: FieldState,
    handle_x: FieldState,
    handle_y: FieldState,
    rotation: FieldState,
}

#[derive(Default)]
pub struct Inspector {
    fields: Fields,
    picker: Option<Picker>,
    opens: u32,
    draft: Option<(ElementId, String)>,
    name_key: String,
    text_key: String,
    requests: Vec<Request>,
    picker_height: f32,
    window: Option<(f32, f32)>,
}

impl Inspector {
    pub fn picker(&self) -> Option<ColorTarget> {
        self.picker.as_ref().map(|p| p.target)
    }

    pub fn take_requests(&mut self) -> Vec<Request> {
        std::mem::take(&mut self.requests)
    }
}

fn access(target: Target) -> fn(&mut App) -> &mut FieldState {
    match target {
        Target::X => |s| &mut s.inspector.fields.x,
        Target::Y => |s| &mut s.inspector.fields.y,
        Target::Width => |s| &mut s.inspector.fields.width,
        Target::Height => |s| &mut s.inspector.fields.height,
        Target::Name => |s| &mut s.inspector.fields.name,
        Target::Fill => |s| &mut s.inspector.fields.fill,
        Target::Stroke => |s| &mut s.inspector.fields.stroke,
        Target::StrokeWidth => |s| &mut s.inspector.fields.stroke_width,
        Target::Text => |s| &mut s.inspector.fields.text,
        Target::FontSize => |s| &mut s.inspector.fields.font_size,
        Target::CanvasWidth => |s| &mut s.inspector.fields.canvas_width,
        Target::CanvasHeight => |s| &mut s.inspector.fields.canvas_height,
        Target::CanvasColor => |s| &mut s.inspector.fields.canvas_color,
        Target::PointX => |s| &mut s.inspector.fields.point_x,
        Target::PointY => |s| &mut s.inspector.fields.point_y,
        Target::HandleX => |s| &mut s.inspector.fields.handle_x,
        Target::HandleY => |s| &mut s.inspector.fields.handle_y,
        Target::Rotation => |s| &mut s.inspector.fields.rotation,
    }
}

fn state(inspector: &Inspector, target: Target) -> &FieldState {
    let f = &inspector.fields;
    match target {
        Target::X => &f.x,
        Target::Y => &f.y,
        Target::Width => &f.width,
        Target::Height => &f.height,
        Target::Name => &f.name,
        Target::Fill => &f.fill,
        Target::Stroke => &f.stroke,
        Target::StrokeWidth => &f.stroke_width,
        Target::Text => &f.text,
        Target::FontSize => &f.font_size,
        Target::CanvasWidth => &f.canvas_width,
        Target::CanvasHeight => &f.canvas_height,
        Target::CanvasColor => &f.canvas_color,
        Target::PointX => &f.point_x,
        Target::PointY => &f.point_y,
        Target::HandleX => &f.handle_x,
        Target::HandleY => &f.handle_y,
        Target::Rotation => &f.rotation,
    }
}

pub fn read_only(engine: &dyn Engine) -> bool {
    engine.mode() != EngineMode::Ready
}

fn flag(selection: &SelectionInfo, field: Field) -> Option<FieldValue> {
    selection.fields.get(&field).cloned()
}

fn same_bool(value: &Option<FieldValue>, wanted: bool) -> bool {
    *value == Some(FieldValue::Same(Scalar::Bool(wanted)))
}

pub fn frozen(engine: &dyn Engine, selection: &SelectionInfo) -> bool {
    let locked = flag(selection, Field::Locked);
    read_only(engine) || same_bool(&locked, true) || locked == Some(FieldValue::Mixed)
}

pub fn field_color(value: Option<&FieldValue>) -> Option<String> {
    match value {
        Some(FieldValue::Same(Scalar::Text(text))) => Some(text.clone()),
        _ => None,
    }
}

pub fn picker_props(engine: &dyn Engine, target: ColorTarget) -> Option<PickerProps> {
    match target {
        ColorTarget::Canvas => {
            let value = engine.doc().canvas.color.to_string();
            Some(PickerProps {
                allow_none: true,
                value: Some(value),
                disabled: read_only(engine),
                label: "Color",
            })
        }
        ColorTarget::Fill | ColorTarget::Stroke => {
            let selection = engine.selection();
            let field = match target {
                ColorTarget::Fill => Field::Fill,
                _ => Field::Stroke,
            };
            let value = selection.fields.get(&field)?;
            let mixed = *value == FieldValue::Mixed;
            let color = field_color(Some(value));
            Some(PickerProps {
                allow_none: color.as_deref() == Some("none"),
                value: if mixed { None } else { color },
                disabled: frozen(engine, &selection),
                label: match target {
                    ColorTarget::Fill => "Fill",
                    _ => "Stroke",
                },
            })
        }
    }
}

fn run(app: &mut App, action: Action) {
    if let Err(error) = app.engine.dispatch(action) {
        eprintln!("mappd: panel action refused: {error}");
    }
}

fn guarded(app: &mut App, action: Action) {
    if !read_only(app.engine.as_ref()) {
        run(app, action);
    }
}

pub fn sync(app: &mut App) {
    let selection = app.engine.selection();
    let primary = selection
        .primary
        .as_ref()
        .map_or("none".to_owned(), |id| id.0.clone());
    let name_key = match selection.size {
        1 => format!("name-{primary}"),
        _ => format!("names-{}", selection.selection_revision),
    };
    let text_key = format!("text-{primary}");
    let inspector = &mut app.inspector;
    if inspector.name_key != name_key {
        inspector.name_key = name_key;
        inspector.fields.name = FieldState::default();
    }
    if inspector.text_key != text_key {
        inspector.text_key = text_key;
        inspector.fields.text = FieldState::default();
    }
}

pub fn field_event(app: &mut App, target: Target, event: FieldEvent, tx: &mut Tx) {
    match event {
        FieldEvent::Committed(value) => {
            if target == Target::Name {
                app.inspector.draft = None;
            }
            if let Some(action) = commit(target, &value, None) {
                guarded(app, action);
            }
        }
        FieldEvent::Scrubbed { value, session } => {
            if let Some(action) = commit(target, &value, Some(scrub_key(target, session))) {
                guarded(app, action);
            }
        }
        FieldEvent::Undo => guarded(app, Action::Undo),
        FieldEvent::Redo => guarded(app, Action::Redo),
        FieldEvent::Leave => tx.focus("stage", false),
        FieldEvent::Drafted(value) => {
            let selection = app.engine.selection();
            if let (Target::Name, 1, Some(id)) = (target, selection.size, selection.primary) {
                app.inspector.draft = Some((id, value));
            }
        }
        FieldEvent::Picked(value) => {
            let draft = app.inspector.draft.take();
            if let (Target::Name, Some((id, _))) = (target, draft) {
                guarded(app, Action::RenameTo { id, name: value });
            }
        }
    }
}

pub fn toggle_picker(app: &mut App, target: ColorTarget) {
    let inspector = &mut app.inspector;
    if inspector.picker() == Some(target) {
        inspector.picker = None;
        return;
    }
    let Some(props) = picker_props(app.engine.as_ref(), target) else {
        return;
    };
    app.inspector.opens += 1;
    let mut picker = Picker::new(target, &props);
    picker.height = app.inspector.picker_height;
    app.inspector.picker = Some(picker);
}

pub fn close_picker(app: &mut App) {
    app.inspector.picker = None;
}

pub fn picker_measured(app: &mut App, height: f32) {
    app.inspector.picker_height = height;
    if let Some(picker) = app.inspector.picker.as_mut() {
        picker.height = height;
    }
}

pub fn window_moved(app: &mut App, size: (f32, f32)) {
    let resized = app
        .inspector
        .window
        .is_some_and(|(w, h)| (w - size.0).abs() > 0.5 || (h - size.1).abs() > 0.5);
    app.inspector.window = Some(size);
    if resized {
        close_picker(app);
    }
}

pub fn picker_emit(app: &mut App, emit: Option<Emit>) {
    let Some(target) = app.inspector.picker() else {
        return;
    };
    match emit {
        Some(Emit::Close) => close_picker(app),
        Some(Emit::Picked { value, session }) => {
            let Some(paint) = color::paint_of(&value) else {
                return;
            };
            let coalesce = session.map(|s| color_key(target, app.inspector.opens, s));
            guarded(app, paint_action(target, paint, coalesce));
        }
        None => {}
    }
}

pub fn with_picker(app: &mut App, act: impl FnOnce(&mut Picker, &PickerProps) -> Option<Emit>) {
    let Some(target) = app.inspector.picker() else {
        return;
    };
    let Some(props) = picker_props(app.engine.as_ref(), target) else {
        return;
    };
    let emit = app.inspector.picker.as_mut().and_then(|p| act(p, &props));
    picker_emit(app, emit);
}

pub fn swatch(app: &mut App, hex: &str, stroke: bool) {
    if read_only(app.engine.as_ref()) {
        return;
    }
    let selection = app.engine.selection();
    if selection.size == 0 {
        return;
    }
    let has = |field| selection.fields.contains_key(&field);
    let target = if (stroke && has(Field::Stroke)) || !has(Field::Fill) {
        ColorTarget::Stroke
    } else {
        ColorTarget::Fill
    };
    if let Some(paint) = color::paint_of(hex) {
        run(app, paint_action(target, paint, None));
    }
}

fn labelled(patch: Patch, label: &str) -> Action {
    Action::Patch {
        ids: None,
        patch,
        label: label.to_owned(),
        coalesce: None,
    }
}

pub fn align(app: &mut App, to: AlignTo) {
    guarded(app, Action::Align(to));
}

pub fn reorder(app: &mut App, to: Reorder) {
    guarded(app, Action::Reorder(to));
}

pub fn set_locked(app: &mut App, locked: bool) {
    let patch = Patch {
        locked: Some(locked),
        ..Patch::default()
    };
    guarded(app, labelled(patch, if locked { "Lock" } else { "Unlock" }));
}

pub fn set_visible(app: &mut App, visible: bool) {
    let patch = Patch {
        visible: Some(visible),
        ..Patch::default()
    };
    guarded(app, labelled(patch, if visible { "Show" } else { "Hide" }));
}

pub fn set_bindable(app: &mut App, bindable: bool) {
    let patch = Patch {
        bindable: Some(bindable),
        ..Patch::default()
    };
    let label = if bindable { "Bindable" } else { "Not bindable" };
    guarded(app, labelled(patch, label));
}

pub fn remove(app: &mut App) {
    guarded(app, Action::Remove);
}

pub fn edit_points(app: &mut App) {
    guarded(app, Action::EnterPoints(None));
}

pub fn done_points(app: &mut App) {
    run(app, Action::ExitPoints);
}

pub fn point_edit(app: &mut App, edit: PointEdit) {
    guarded(app, Action::PointEdit(edit));
}

pub fn point_flag(app: &mut App, flag: PointFlag, on: bool) {
    run(app, Action::PointFlag { flag, on });
}

pub fn open_fit(app: &mut App) {
    guarded(app, Action::OpenFit);
}

pub fn apply_fit(app: &mut App) {
    guarded(app, Action::ApplyFit);
}

pub fn cancel_fit(app: &mut App) {
    run(app, Action::CancelFit);
}

pub fn reset_rotation(app: &mut App) {
    guarded(
        app,
        Action::Rotate {
            by: None,
            to: Some(0.0),
            coalesce: None,
        },
    );
}

pub fn add_row(app: &mut App, id: ElementId) {
    guarded(app, Action::AddElementRows(Some(vec![id])));
}

pub fn add_rows(app: &mut App) {
    guarded(app, Action::AddSelectionRows);
}

pub fn suggestion(app: &mut App, name: &str) {
    if read_only(app.engine.as_ref()) {
        return;
    }
    if let Some(action) = commit(Target::Name, name, None) {
        app.inspector.draft = None;
        run(app, action);
    }
}

pub fn request(app: &mut App, request: Request) {
    let free = matches!(request, Request::Row(_));
    if !free && read_only(app.engine.as_ref()) {
        return;
    }
    if let Request::Row(_) = request {
        app.screen = Screen::Names;
    }
    app.inspector.requests.push(request);
}
