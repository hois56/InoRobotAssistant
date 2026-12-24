use crate::ui::{tag, text, Node};

// The live window and CSV viewer use the same controls. The simulation owns
// the robot connection, so Trace only chooses which robot signals to display.
macro_rules! control {
    ($id:literal, $label:literal $(, $tip:literal)?) => {
        tag("button", &[("id", concat!("trace-", $id)), ("type", "button"),
            ("data-trace-label", $label) $(, ("data-trace-tip", $tip))?], &[text($label)])
    };
}

#[rustfmt::skip]
pub(super) const VIEW: Node = tag("aside", &[("id", "trace-panel"), ("class", "trace-panel panel-user-hidden panel-edge-resizable"), ("aria-label", "Trace")], &[
    tag("div", &[("class", "trace-panel-header")], &[
        tag("h2", &[], &[
            tag("i", &[("class", "fa-solid fa-chart-line"), ("aria-hidden", "true")], &[]),
            text(" Trace"),
        ]),
        tag("div", &[("class", "panel-header-actions")], &[
            tag("button", &[("type", "button"), ("data-panel-action", "popout"), ("data-panel-id", "trace-panel"), ("title", "별도 창으로 분리"), ("aria-label", "Trace를 별도 창으로 분리")], &[
                tag("i", &[("class", "fa-solid fa-up-right-from-square")], &[]),
            ]),
            tag("button", &[("type", "button"), ("data-panel-action", "hide"), ("data-panel-id", "trace-panel"), ("title", "숨기기"), ("aria-label", "Trace 숨기기")], &[
                tag("i", &[("class", "fa-solid fa-eye-slash")], &[]),
            ]),
        ]),
    ]),
    tag("div", &[("class", "trace-panel-content"), ("data-panel-drag-ignore", ""), ("data-i18n-skip", "")], &[
        tag("div", &[("class", "trace-toolbar"), ("role", "group"), ("data-trace-aria", "수집 및 파일 작업")], &[
            tag("details", &[("id", "trace-robots")], &[
                tag("summary", &[("id", "trace-source")], &[]),
                tag("div", &[("id", "trace-robot-list")], &[]),
            ]),
            tag("div", &[("id", "trace-capture"), ("class", "trace-toolbar-group")], &[
                control!("start", "수집 시작"),
                control!("stop", "정지"),
                control!("reset", "초기화", "수집 데이터를 초기화합니다"),
                tag("label", &[("class", "trace-interval-label")], &[
                    tag("span", &[("data-trace-label", "수집 주기")], &[text("수집 주기")]),
                    tag("select", &[("id", "trace-interval")], &[]),
                ]),
            ]),
            tag("div", &[("id", "trace-file-period"), ("hidden", "")], &[
                tag("strong", &[("id", "trace-file-name")], &[]),
                tag("span", &[("data-trace-label", "기록 구간")], &[text("기록 구간")]),
                tag("span", &[("id", "trace-file-times")], &[]),
            ]),
            tag("div", &[("class", "trace-toolbar-group trace-file-controls")], &[
                control!("load", "CSV 열기"),
                tag("input", &[("id", "trace-file-input"), ("type", "file"), ("accept", ".csv,text/csv"), ("hidden", "")], &[]),
                control!("save", "CSV 저장"),
                control!("toggle-log", "통신 로그"),
                tag("select", &[("id", "trace-language"), ("data-trace-aria", "언어")], &[]),
            ]),
        ]),
        tag("div", &[("class", "trace-main-area")], &[
            tag("section", &[("id", "trace-channels"), ("class", "trace-channel-panel"), ("aria-labelledby", "trace-channel-title")], &[
                tag("div", &[("class", "trace-channel-header")], &[
                    tag("h2", &[("id", "trace-channel-title"), ("data-trace-label", "채널")], &[text("채널")]),
                    tag("span", &[("id", "trace-channel-count")], &[]),
                    control!("reset-channels", "전체 해제", "선택한 채널을 모두 해제합니다"),
                    tag("button", &[("id", "trace-toggle-channels"), ("type", "button"), ("aria-controls", "trace-channel-list"), ("aria-expanded", "true")], &[text("‹")]),
                ]),
                tag("div", &[("id", "trace-channel-list")], &[]),
            ]),
            tag("div", &[("id", "trace-splitter"), ("role", "separator"), ("tabindex", "0"), ("aria-orientation", "vertical"),
                ("aria-controls", "trace-channels"), ("data-trace-aria", "채널 창 너비"), ("data-trace-tip", "좌우로 드래그하여 채널 창 너비 조절")], &[]),
            tag("section", &[("class", "trace-chart-area"), ("aria-labelledby", "trace-plot-title")], &[
                tag("div", &[("class", "trace-chart-header")], &[
                    tag("div", &[("class", "trace-plot-title")], &[
                        tag("h2", &[("id", "trace-plot-title"), ("data-trace-label", "트레이스 파형")], &[text("트레이스 파형")]),
                        tag("span", &[("id", "trace-status-badge"), ("role", "status")], &[]),
                    ]),
                    tag("div", &[("class", "trace-plot-tools"), ("role", "group"), ("data-trace-aria", "파형 도구")], &[
                        control!("follow", "최근 5초", "최근 5초를 따라가며 파형을 표시합니다"),
                        control!("fit", "전체 보기", "저장된 전체 구간과 파형을 화면에 맞춥니다"),
                        control!("mode-pan", "화면 이동", "그래프를 드래그하여 이동합니다"),
                        control!("mode-zoom", "구간 확대", "드래그한 구간을 확대합니다"),
                        control!("mode-move", "파형 이동", "선택한 파형의 표시 위치를 위아래로 옮깁니다"),
                        control!("mode-scale", "개별 축척", "채널마다 독립된 축척을 사용합니다"),
                        control!("mode-measure", "A/B 측정", "두 커서 사이의 시간과 채널 값을 측정합니다"),
                        control!("toggle-dots", "샘플 점", "수집한 샘플 위치를 점으로 표시합니다"),
                    ]),
                ]),
                tag("div", &[("id", "trace-chart-container")], &[
                    tag("canvas", &[("id", "trace-canvas"), ("tabindex", "0"), ("data-trace-aria", "시간에 따른 선택 채널의 파형")], &[]),
                    tag("div", &[("id", "trace-chart-empty")], &[]),
                    tag("div", &[("id", "trace-cursor-readout"), ("hidden", "")], &[]),
                    tag("section", &[("id", "trace-measure-panel"), ("aria-labelledby", "trace-measure-title"), ("hidden", "")], &[
                        tag("div", &[("class", "trace-measure-header")], &[
                            tag("h3", &[("id", "trace-measure-title"), ("data-trace-label", "A/B 구간 측정")], &[text("A/B 구간 측정")]),
                            tag("button", &[("id", "trace-close-measure"), ("type", "button"), ("data-trace-aria", "측정 닫기")], &[text("×")]),
                        ]),
                        tag("div", &[("class", "trace-measure-time")], &[
                            tag("span", &[("data-trace-label", "시간 차이")], &[text("시간 차이")]),
                            tag("strong", &[("id", "trace-delta-time")], &[]),
                        ]),
                        tag("div", &[("id", "trace-measure-body")], &[]),
                        tag("span", &[("data-trace-resize", "left")], &[]),
                        tag("span", &[("data-trace-resize", "right")], &[]),
                    ]),
                ]),
                tag("div", &[("id", "trace-legend"), ("role", "group"), ("data-trace-aria", "선택 채널 범례")], &[]),
            ]),
        ]),
        tag("section", &[("id", "trace-log-panel"), ("hidden", "")], &[
            tag("div", &[("class", "trace-log-header")], &[
                tag("h3", &[("data-trace-label", "통신 로그")], &[text("통신 로그")]),
                control!("clear-log", "로그 지우기"),
            ]),
            tag("div", &[("id", "trace-log-body"), ("role", "log")], &[]),
        ]),
        tag("div", &[("class", "trace-footer")], &[
            tag("span", &[("id", "trace-footer-source"), ("role", "status")], &[]),
            tag("span", &[("id", "trace-footer-interval")], &[]),
            tag("span", &[("id", "trace-footer-channel-count")], &[]),
            tag("span", &[("id", "trace-point-count")], &[]),
        ]),
    ]),
]);
