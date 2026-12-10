# 테스트 디렉터리

| 경로 | 내용 |
| --- | --- |
| `fast/` | Node.js 빠른 회귀 검사 |
| `tooling/` | 검사 대상 선택 등 테스트 도구 검사 |
| `ui/` | Playwright 브라우저 검사 |
| [fixtures/](fixtures/README.md) | 구매 코드, 다운로드 연결, 생성기 출력의 회귀 기준값 |

검사 명령과 실행 예시는 [TESTING.md](../TESTING.md)에 있습니다.

## 시뮬레이션 우클릭 메뉴

[`ui/simulation-context-menu.spec.mjs`](ui/simulation-context-menu.spec.mjs)는 실제 우클릭 드래그로 카메라를 옮긴 뒤 버튼을 놓을 때와, 3D 화면 위의 표시 요소 및 모델 트리·프로그램 패널의 공백에서 브라우저 기본 메뉴가 차단되는지 확인합니다. 기본 메뉴 차단은 이벤트의 `defaultPrevented`로 확인합니다.

카메라 이동 후 모델 트리와 프로그램 행의 앱 메뉴가 각각 열리고, 프로그램 메뉴의 위치 값 확인 명령이 동작하는지도 확인합니다. 이전 드래그 상태가 패널의 앱 메뉴를 막으면 실패합니다.
