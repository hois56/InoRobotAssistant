use crate::ui::{tag, text, Node};

#[rustfmt::skip]
pub(super) const VIEW: Node = tag("aside", &[("id", "view-presets-panel"), ("class", "view-presets-panel panel-user-hidden"), ("aria-label", "사용자 뷰 저장")], &[
    text("\n                "),
    tag("div", &[("class", "view-presets-header")], &[
        text("\n                    "),
        tag("h2", &[], &[
            tag("i", &[("class", "fa-solid fa-camera")], &[]),
            text(" 사용자 뷰"),
        ]),
        text("\n                    "),
        tag("div", &[("class", "panel-header-actions")], &[
            text("\n                        "),
            tag("button", &[("type", "button"), ("data-panel-action", "popout"), ("data-panel-id", "view-presets-panel"), ("title", "새 창으로 열기"), ("aria-label", "사용자 뷰 패널을 새 창으로 열기")], &[
                tag("i", &[("class", "fa-solid fa-up-right-from-square")], &[]),
            ]),
            text("\n                        "),
            tag("button", &[("type", "button"), ("data-panel-action", "hide"), ("data-panel-id", "view-presets-panel"), ("title", "숨기기"), ("aria-label", "사용자 뷰 창 숨기기")], &[
                tag("i", &[("class", "fa-solid fa-eye-slash")], &[]),
            ]),
            text("\n                    "),
        ]),
        text("\n                "),
    ]),
    text("\n                "),
    tag("div", &[("class", "view-presets-content")], &[
        text("\n                    "),
        tag("div", &[("class", "view-record-actions")], &[
            tag("button", &[("id", "view-record"), ("type", "button"), ("aria-pressed", "false")], &[
                tag("span", &[("class", "record-symbol"), ("aria-hidden", "true")], &[]),
                tag("span", &[("data-record-label", "")], &[text("녹화 시작")]),
            ]),
            tag("button", &[("id", "view-record-edit"), ("type", "button"), ("aria-haspopup", "dialog"), ("aria-controls", "recording-editor"), ("title", "녹화 편집"), ("data-i18n-title", "legacy.녹화 편집")], &[
                tag("i", &[("class", "fa-solid fa-scissors"), ("aria-hidden", "true")], &[]),
                tag("span", &[("data-i18n", "legacy.편집")], &[text("편집")]),
            ]),
            tag("button", &[("id", "view-record-end"), ("type", "button"), ("disabled", ""), ("title", "녹화 종료"), ("data-i18n-title", "legacy.녹화 종료")], &[
                tag("i", &[("class", "fa-solid fa-stop"), ("aria-hidden", "true")], &[]),
                tag("span", &[("data-i18n", "legacy.종료")], &[text("종료")]),
            ]),
            tag("button", &[("id", "view-record-save"), ("type", "button"), ("disabled", "")], &[
                tag("i", &[("class", "fa-solid fa-floppy-disk"), ("aria-hidden", "true")], &[]),
                tag("span", &[("data-save-label", "")], &[text("Save")]),
            ]),
            tag("button", &[("id", "btn-capture-png"), ("type", "button"), ("disabled", ""), ("title", "투명 PNG 저장"), ("data-i18n-title", "legacy.투명 PNG 저장")], &[
                tag("i", &[("class", "fa-solid fa-camera"), ("aria-hidden", "true")], &[]),
                tag("span", &[("data-i18n", "legacy.캡처")], &[text("캡처")]),
            ]),
        ]),
        tag("div", &[("class", "view-image-options")], &[
            tag("div", &[("role", "radiogroup"), ("aria-labelledby", "view-background-label")], &[
                tag("span", &[("id", "view-background-label"), ("data-i18n", "legacy.배경")], &[text("배경")]),
                tag("input", &[("type", "radio"), ("name", "view-background"), ("value", "default"), ("checked", ""), ("aria-label", "기본 배경"), ("data-i18n-aria-label", "legacy.기본 배경"), ("title", "기본 배경"), ("data-i18n-title", "legacy.기본 배경")], &[]),
                tag("input", &[("type", "radio"), ("name", "view-background"), ("value", "black"), ("aria-label", "검은색 그라데이션"), ("data-i18n-aria-label", "legacy.검은색 그라데이션"), ("title", "검은색 그라데이션"), ("data-i18n-title", "legacy.검은색 그라데이션")], &[]),
                tag("input", &[("type", "radio"), ("name", "view-background"), ("value", "#00ff00"), ("aria-label", "초록색"), ("data-i18n-aria-label", "legacy.초록색"), ("title", "초록색"), ("data-i18n-title", "legacy.초록색")], &[]),
            ]),
            tag("label", &[("title", "모델에 맞춰 여백을 줄입니다. 끄면 전체 구도를 저장합니다."), ("data-i18n-title", "legacy.모델에 맞춰 여백을 줄입니다. 끄면 전체 구도를 저장합니다.")], &[
                tag("input", &[("id", "capture-trim"), ("type", "checkbox"), ("checked", "")], &[]),
                tag("span", &[("data-i18n", "legacy.여백 줄이기")], &[text("여백 줄이기")]),
            ]),
            tag("div", &[("role", "radiogroup"), ("aria-label", "캡처 및 녹화 해상도"), ("data-i18n-aria-label", "legacy.캡처 및 녹화 해상도"),
                ("title", "캡처와 녹화 영상에 적용됩니다. 녹화 후에도 변경할 수 있습니다."), ("data-i18n-title", "legacy.캡처와 녹화 영상에 적용됩니다. 녹화 후에도 변경할 수 있습니다.")], &[
                tag("label", &[], &[tag("input", &[("type", "radio"), ("name", "capture-resolution"), ("value", "1920"), ("checked", "")], &[]), text("FHD")]),
                tag("label", &[], &[tag("input", &[("type", "radio"), ("name", "capture-resolution"), ("value", "3840")], &[]), text("4K")]),
            ]),
        ]),
        super::view_presets_list::VIEW,
        text("\n                "),
    ]),
    text("\n            "),
]);
