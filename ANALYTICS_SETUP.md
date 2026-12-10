# 방문자 분석 설정

사이트는 Cloudflare Web Analytics를 사용하도록 모든 HTML 진입 페이지에 공통 로더를 추가해 두었습니다.
Beacon token은 `analytics-config.js`에 입력되어 있으며, 배포 후 페이지별 분석이 시작됩니다.

## Cloudflare 토큰 입력

1. Cloudflare Dashboard에서 **Web Analytics**를 엽니다.
2. `Add a site`에서 `inovancerobot.com`을 등록합니다.
3. `Manage site`의 beacon token을 복사합니다.
4. [`analytics-config.js`](analytics-config.js)의 `token` 값에 붙여 넣습니다.
5. 변경사항을 GitHub Pages에 배포합니다.

토큰은 브라우저에 전달되는 공개 식별자이므로 소스에 포함되어도 정상입니다. API 키나 비밀번호를 입력하면 안 됩니다.

운영 집계는 HTTPS의 정확한 운영 호스트(inovancerobot.com, www.inovancerobot.com)에서만 전송합니다. localhost, 로컬 IP, 파일 열기 및 미리보기 주소에서는 분석 비콘과 누적 카운터 요청을 전송하지 않습니다.

## 방문자 분석

사이트에는 목적이 다른 두 지표가 있습니다.

- 페이지별 방문·유입·기기 통계는 Cloudflare Web Analytics에서 확인합니다.
- 홈 하단의 누적 방문자 수는 전용 Cloudflare Worker와 SQLite 기반 Durable Object에서 집계합니다.

누적 카운터는 확인된 운영값 `2,031`을 승계 하한으로 사용하고, 같은 방문자 조합은 5분 동안 한 번만
반영합니다. 총계 증가와 중복 확인을 하나의 원자 트랜잭션으로 처리하므로 동시 방문으로 증가분이
유실되지 않습니다. 이전 Workers KV는 배포 전후의 증가분을 무손실로 승계하는 전환 용도로만 남겨 둡니다.
배포와 승계 확인 절차는 [`5_Software/visitor-counter-worker/README.md`](5_Software/visitor-counter-worker/README.md)를
따릅니다.

## 확인 방법

### 일별 고유 IP와 방문 동선

- `Daily`와 홈의 누적 카운터는 기존과 동일하게 둡니다. 새 `고유 IP 분석` 탭에 KST 날짜, 고유 IP, 접속 수, IP당 접속 평균과 관측 페이지 로드 수를 기록합니다. 한 IP에서 마지막 활동으로부터 30분 이상 지나면 새 접속이며, 자정에도 새로 셉니다. 공유 IP/VPN은 여러 사람을 하나로 합칠 수 있습니다.
- 별도 웹 화면 없이 같은 방문기록 파일의 `방문 동선` 탭에서 최근 완료된 하루의 동선, 페이지별 표시 시간, 동선 전체 표시 시간과 해당 탭의 당일 접속 수를 확인합니다. 한 동선은 최대 30단계이며, 하루 최대 300개를 공개 메뉴 이름 기준으로 정렬해 표시합니다. 정확한 접속 시각, URL 매개변수, 입력값, 원본 IP, 해시, 탭 식별자는 시트에 쓰지 않습니다. 공유 권한은 파일 단위로 적용되므로 시트를 공개 링크나 외부 공유로 전환하지 않습니다.
- 공개 Worker의 `/daily-ip`는 수집 전용이며, 동선 조회는 Worker 간 비공개 연결로만 수행합니다. 수집 저장소의 임시 해시와 방문 동선은 둘째 날 자정에 제거됩니다. 시트의 동선 표는 매일 최근 완료일로 교체되지만 Google Sheets 수정 기록의 보관은 Google Drive 정책을 따릅니다. 집계가 시작되기 전의 수치나 동선은 복원되지 않습니다.
- 화면 표시 시간은 탭이 보이는 구간만 더합니다. 숨김·페이지 이탈이나 최대 1분 간격으로 기록합니다. 입력 활동이나 실제로 읽었는지는 측정하지 않습니다. 네트워크가 끊기거나 브라우저가 즉시 종료되면 마지막 구간이 빠질 수 있습니다. 자정을 넘어 같은 화면에 머물면 다음 날에는 새 페이지를 열 때부터 다시 측정합니다.
- 배포 전 현재 운영 Worker 소스 및 설정(기존 Daily 집계와 오전 9시 홈 수집 포함)을 확보하고 그 위에 이 변경만 병합합니다. 사이트 및 운영 Worker와 시트 권한을 검증한 후 수집을 시작합니다.
- 시트에 `고유 IP 분석` 탭(5,000행 이상)과 `방문 동선` 탭(305행 이상)을 준비합니다. 별도 관리자 로그인이나 동선 조회 토큰은 필요하지 않습니다. 수집 시작일 변수 `DAILY_IP_START_DATE`는 모든 배포가 준비된 뒤 맞는 첫 완전한 KST 날짜로 설정하고 이후 변경하지 않습니다.
- 기존 10:00 KST 저장과 별도로 새 지표도 같은 스케줄에서 기록합니다. 관측이 없는 날짜는 0으로 단정하지 않고 `미관측`이라고 남깁니다.

### 기존 페이지 분석 확인

배포 후 다음 페이지를 차례로 열고 Cloudflare Web Analytics에서 Path 기준으로 확인합니다.

- `/`
- `/2_3DSimulation/`
- `/3_ToolSelector/`
- `/6_Document/`
- `/privacy/`

시뮬레이션 페이지에 진입하면 `/2_3DSimulation/`의 페이지뷰가 증가합니다. 데이터가 대시보드에 나타나기까지 몇 분이 걸릴 수 있습니다.

## Microsoft 제출용 공개 URL

개인정보처리방침 URL은 다음과 같습니다.

`https://inovancerobot.com/privacy/`

Microsoft Advertising 또는 Bing Webmaster Tools에서 도메인을 등록할 때는 `https://inovancerobot.com/`을 사이트 URL로 사용하고, 위 개인정보처리방침 링크가 홈페이지 하단에 표시되는지 확인합니다. 도메인 소유권 확인 자체는 Microsoft 계정에서 meta 태그, XML 파일 또는 DNS 방식으로 별도 진행해야 합니다.
