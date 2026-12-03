# 패널 명령 세트·도움말

사용자는 패널 아래쪽 「명령 세트」 목록에서 지금 작업 폴더의 `.remoteps` 를 눌러 편집기 탭으로 열고, 탭 바 ＋ 메뉴 「새 원격 명령 세트」 로 새 세트를 만든다. 패널 위 「도움말」 은 연결 도움말(`docs/help.md` 사본)을 탭으로 열고, 「setup 폴더」 는 원격PC 준비 스크립트 폴더를 탐색기로 연다.

## Sub-features

- `sets-list` — 작업 폴더의 `.remoteps` 목록. 없으면 「작업 폴더에 .remoteps 가 없다…」, 작업 폴더가 없으면 「열린 작업 폴더가 없다…」.
- `sets-open` — 목록 항목을 누르면 그 파일이 편집기 탭으로 열린다.
- `sets-new` — 탭 바 ＋ 메뉴 「새 원격 명령 세트」 가 `samples/new.remoteps` 로 새 파일을 만든다.
- `help-open` — 「도움말」 → 마크다운 탭 「Remote PowerShell Commands — 연결 도움말」.
- `setup-folder` — 「setup 폴더」 → 탐색기 창.

## How to get to it (user POV)

- 「원격 명령」 패널을 연다. 세트 목록은 패널 아래, 도움말·setup 폴더는 「원격PC」 제목 아래 단추 줄.

## Driving it with remote-ps-verify

Preconditions:

- launch·doctor ok, 패널이 열려 있다. `open-set -Name smoke` 를 하면 그 사본이 목록에 나온다. 단계는 `-Scope window`.

- **목록.** `$H act -Run <id> -Scope window -Name 01-sets -Steps '[{"wait":"<id>-smoke.remoteps"}]'`. 목록 항목 「<id>-smoke.remoteps」 가 보인다.
- **열기.** 먼저 그 탭을 닫은 상태에서 `{"click":{"name":"<id>-smoke.remoteps","role":"단추","after":"명령 세트"}}` → `{"wait":"원격PC에서 실행기 동작"}`. 편집기 탭이 열리고 세트 이름 「스모크」 와 설명이 보인다.
- **도움말.** `$H act -Run <id> -Scope window -Name 02-help -Steps '[{"click":{"name":"도움말","role":"단추","after":"원격PC"}},{"wait":"연결 도움말","timeoutMs":15000}]'`. 도움말 탭이 열리고 「파일 올리기」 절이 있다. 열린 도움말 탭(제목 「help.md」)은 `{"click":{"name":"탭 닫기","role":"단추","nth":0}}` 로 닫는다 — 다른 탭의 닫기 단추 이름은 「탭 닫기 <제목>」 이라 이름이 정확히 「탭 닫기」 인 단추끼리만 센다(2026-12-03 실측 — `nth:1` 은 실패). 사본은 작업 폴더 `.remote-ps-help\help.md` 에 생긴다.

## Gotchas

- 세트 목록은 「지금 작업 폴더」 의 `.remoteps` 를 보인다. `open-set` 이 연 사본의 작업 폴더는 Orca 프로젝트 「remote-ps-verify-sets」 라, 그 프로젝트가 활성일 때 목록에 `<id>-smoke.remoteps` 가 나온다(2026-11-26 실측).
- `sets-new` 는 사용자 작업 폴더에 새 파일을 만든다 — 만들었으면 그 파일을 지우고 탭을 닫는다. 아직 이 하니스로 돌리지 않았다.
- 「setup 폴더」 는 편집기 밖 탐색기 창을 띄운다 — 하니스는 그 창을 조작하지 않는다. 탐색기 창이 떴는지만 `orca computer list-windows --app explorer` 로 본다.
- 이 기능의 목록·도움말 단계는 트리에서 본 이름으로 썼고 아직 끝까지 돌리지 않았다.
