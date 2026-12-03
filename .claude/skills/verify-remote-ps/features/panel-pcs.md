# 패널 원격PC

사용자는 오른쪽 사이드바 「원격 명령」 패널 위쪽에서 연결할 원격PC 를 관리한다 — 「원격PC」 제목 아래에 「개발PC WinRM 서비스」 전환이 있고, 가로선 아래 오른쪽 끝에 「전체 연결」 단추, 그 아래 원격PC 카드가 온다(개발PC 카드는 없다). 카드 목록과 「명령 세트」 제목 사이에도 가로선이 있다. PC 를 추가(WinRM·SSH)·수정·삭제하고, 연결을 확인하고, 개발PC 의 WinRM 서비스를 켜고 끄고, 빠진 개발PC 설정을 「설정」 으로 실행한다.

## Sub-features

- `pc-list` — 카드마다 이름·상태 배지(대기·연결됨·실행 중)·연결된 PC 면 그 옆 「스마트 앱 컨트롤: 켬·평가·끔·미지원·확인 실패」 배지(켬·평가는 경고색 · 값은 `pcs.list` 의 `smartAppControl`)·연결 정보 줄, 「<이름> 연결 확인」·「<이름> 수정」·「<이름> 삭제」.
- `pc-add` — 「＋ PC」 → 「원격PC 추가」 폼(연결 방식 WinRM/SSH · 이름 · 호스트 · 사용자 · 비밀번호 또는 개인키 파일 · 원격 작업 폴더) → 「추가」.
- `pc-edit-remove` — 수정 폼 「저장」(비밀번호 비우면 유지), 삭제.
- `pc-test` — 연결 확인 결과가 패널 위 알림 줄에 뜬다(오류 코드별 조치 문장).
- `pc-connect-all` — 카드 목록 위 오른쪽 「전체 연결」 → 알림 줄 「전체 연결: 연결됨 n/m」(실패가 있으면 「 · 실패 — <이름>: <사유>」), 연결된 카드 배지 「연결됨」.
- `pc-winrm` — 패널 상단 「개발PC WinRM 서비스」 전환(관리자 확인 창).
- `pc-dev-setup` — 「개발PC 설정 필요: …」 줄과 「설정」 단추.

## How to get to it (user POV)

- Orca 오른쪽 사이드바의 「Remote PowerShell Commands: 원격 명령」 단추로 패널을 연다(`orca plugin open local.remote-ps --panel remote-ps` 와 같다).

## Driving it with remote-ps-verify

Preconditions:

- launch·doctor ok, 패널이 열려 있다. 모든 단계는 `-Scope window`.

- **목록 촬영.** `$H shot -Run <id> -Name 01-panel -Panel remote-ps -Width 420`. 「원격PC」 제목 아래에 「개발PC WinRM 서비스」 전환과 상태 글자가 있고, 가로선 아래 오른쪽 끝에 「전체 연결」 단추, 그 아래 원격PC 카드가 있다. 카드 목록 아래에 가로선이 있고 「명령 세트」 제목이 온다. 개발PC(localhost) 카드는 없다.
- **추가(가짜 PC).** `$H act -Run <id> -Scope window -Name 02-pc-add -Steps '[{"click":{"name":"＋ PC","role":"단추"}},{"wait":"원격PC 추가"},{"set":{"role":"편집","after":"이름"},"value":"verify-<id>"},{"set":{"role":"편집","after":"호스트"},"value":"verify-host.invalid"},{"set":{"role":"편집","after":"사용자"},"value":"tester"},{"click":{"name":"추가","role":"단추","after":"원격 작업 폴더"}},{"wait":"verify-<id> 연결 확인"}]'`. 카드 「verify-<id>」 가 생긴다. 앱 밖 `orca plugin dev request <루트> pcs.list` 에 그 이름이 있다.
- **연결 확인 실패.** `{"click":{"name":"verify-<id> 연결 확인","role":"단추"}}` 뒤 알림 줄의 오류 문장을 찍는다(없는 호스트라 실패가 정상).
- **삭제.** `{"click":{"name":"verify-<id> 삭제","role":"단추"}}` → 카드가 사라지고 `pcs.list` 에서 빠진다. cleanup 도 `verify-<id>*` PC 를 지운다.

## Gotchas

- 이 기능의 조작 단계는 2026-11-26 트리의 단추 이름으로 썼고 폼 입력칸은 아직 돌리지 않았다 — 처음 돌릴 때 tree.txt 로 입력칸 이름을 맞춘다.
- 2026-12-03 실측 — 폼의 연결 방식은 라디오 단추다: `{"click":{"name":"SSH","role":"라디오 단추"}}`(-Scope window) 뒤 안내 문구와 「개인키 파일」 칸이 나타난다. 폼은 `{"click":{"name":"취소","role":"단추"}}` 로 닫고, 닫힌 뒤 tree 에 「원격PC 추가」 가 0건이다.
- 사용자의 실제 PC 카드는 수정·삭제·연결 확인하지 않는다(연결 확인도 원격PC 에 접속한다). 이름이 `verify-<id>` 인 PC 만 만진다.
- 「전체 연결」 은 저장된 모든 실제 PC 에 접속한다 — 사용자 허락 없이 누르지 않는다(2026-11-26 11회차는 허락을 받아 눌렀다).
- 가짜 PC 에 실제 비밀번호를 넣지 않는다. 비밀번호 칸은 비우거나 SSH 로 추가한다.
- 「WinRM 서비스」 전환과 「설정」 은 관리자 확인(UAC) 창을 띄우고 개발PC 설정을 바꾼다 — 사용자 승인 없이 누르지 않는다. UAC 창은 하니스가 조작하지 않는다(사용자에게 넘긴다).
- 「도움말」 은 Orca 자체에도 있다 — `"after":"원격PC"` 로 집는다.
- `shot -Panel` 의 `--act` 는 Orca 창이 최소화일 때만 되므로 쓰지 않는다.
