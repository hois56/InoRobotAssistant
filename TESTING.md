# 자동 검사 사용법

작업별 검증 기준은 [AGENTS.md](AGENTS.md)를 따릅니다. 아래 명령은 저장소 루트에서 실행합니다.

## 변경 범위 확인

| 상황 | 명령 |
| --- | --- |
| 작업 중 빠른 검사와 변경 JavaScript 구문 확인 | `npm run test:changed -- <수정한 원본 파일...>` |
| 기능·버그·화면 수정 완료 | `npm run verify:changed -- <수정한 원본 파일...>` |
| 변경 검사 실행 대상 미리 보기 | 위 변경 검사 명령의 경로 앞에 `--list` 추가 |
| 특정 Playwright 검사만 실행 | `npm run test:ui -- <테스트 파일 경로>` |
| 전체 빠른 회귀 검사 | `npm run test:fast` |
| 컨트롤러 브리지 동작 검사 | `npm run test:bridge` |
| 외부 C# 생성기 출력 비교 | `npm run test:dotnet-generator` |

변경 검사에서 경로를 생략하면 스테이징된 변경, 작업 트리 변경, Git이 무시하지 않는 새 파일을 모읍니다. 기존 작업이 섞여 있으면 이번에 수정한 원본 경로를 직접 지정합니다. 버전 기록을 갱신했다면 `0_Home/version-history.json`을 포함해 기록 일관성 검사 대상에 넣습니다.

다음 명령으로 웹 프로젝트 생성기 변경에 적용되는 출력 비교와 화면 검사 대상을 확인할 수 있습니다.

```powershell
npm run verify:changed -- --list 4_ProjectGenerator/generator.js
```

`verify:changed`는 컨트롤러 브리지 경로를 감지하면 Rust 동작 검사와 릴리스 빌드를 실행합니다. 저장소 밖의 C# 생성기만 수정한 경우에는 `npm run verify:changed -- --generator`로 출력 비교를 지정할 수 있습니다. 이 검사에는 외부 `InoRobot_Proejct_Gen_for_SDC` 소스와 템플릿이 필요합니다.

## 저장 감시

- `npm run test:watch`는 저장한 파일을 모아 빠른 검사와 변경 JavaScript 구문 검사를 실행합니다. 시작 직후 전체 검사를 실행하지 않으며, 연속 저장과 검사 중 들어온 후속 저장은 각각 한 번으로 묶습니다.
- `npm run test:watch -- --ui`는 변경 범위에 맞는 화면 검사도 실행하며, 외부 C# 생성기 소스가 있으면 해당 변경을 감시합니다.
- 감시를 끝낼 때는 `Ctrl+C`를 누릅니다.

## 전체 검증

- `npm run verify:full`은 빠른 검사, 저장소 JavaScript 구문 검사, Rust 브리지 동작 검사와 릴리스 빌드, 외부 C# 생성기 출력 비교, Playwright 검사를 실행합니다.
- `npm run verify:ci`는 저장소만 체크아웃한 환경에서 쓸 수 있으며, 외부 C# 생성기 출력 비교를 제외한 전체 검사를 실행합니다.

## 기준 결과 갱신

의도한 출력 변경은 기존 결과 및 승인된 원본과 대조한 뒤 해당 기준 파일만 갱신합니다. 기준 파일의 내용은 [tests/fixtures/README.md](tests/fixtures/README.md)에 설명되어 있습니다.

| 대상 | 갱신 명령 |
| --- | --- |
| 웹 프로젝트 생성기 출력 | `npm run test:project-generator:update-baseline` |
| 외부 C# 생성기 출력 | `npm run test:dotnet-generator:update-baseline` |
