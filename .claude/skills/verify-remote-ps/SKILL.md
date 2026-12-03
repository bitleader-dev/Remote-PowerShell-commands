---
name: verify-remote-ps
description: Remote PowerShell Commands Orca 플러그인(패널 「Renew 테스트」·.renewtest 편집기)을 사용자의 실제 Orca 창에 dev 플러그인으로 올려(orca plugin dev load), orca computer 로 버튼·입력칸을 이름으로 조작하고 스크린샷·트리·부수 효과를 증거로 남긴다. 화면·편집기·워커 동작을 바꾼 뒤 「실제로 되는가」를 증명할 때 쓴다.
---

# verify-remote-ps — Remote PowerShell Commands 플러그인 실물 검증

이 플러그인은 따로 띄우는 앱이 아니라 **사용자가 쓰는 Orca 하나에 올리는 dev 플러그인**이다. 표면은 둘이다 — 오른쪽 사이드바 패널 「Renew 테스트」(`ui/panel/panel.tsx`, components 패널)와 `.renewtest` 파일 편집기 탭(`ui/editor/main.ts`, isolated iframe). 워커(`src/worker.ts`)는 화면 뒤에서 PowerShell 브리지를 돌린다. 조작은 Orca 내장 `orca computer`(`get-app-state`·`click`·`set-value`·`press-key`·`drag`)로 실제 Orca 창의 접근성 트리를 쓴다 — 편집기 iframe 과 패널의 버튼·입력칸이 이름(버튼 글자·placeholder·aria label)으로 보인다. 패널은 Orca 오른쪽 사이드바 단추 「Remote PowerShell Commands: Renew 테스트」 로 열리고, 사이드바 단추 이름도 `orca computer get-app-state --app orca --no-screenshot` 트리에서 읽는다.

모든 조작은 `helpers/remote-ps-verify.ps1` 한 CLI 로 한다(pwsh 7 · 출력은 JSON 한 줄 · `help` 로 전체 문법).

```powershell
$H = "<레포 루트>\.claude\skills\verify-remote-ps\helpers\remote-ps-verify.ps1"
pwsh -NoProfile -File $H help
```

## 전제 (격리 불가)

- **Orca 는 사용자의 실사용 앱이고 단일 인스턴스다** — 이 스킬은 Orca 를 띄우거나 끄지 않는다. Orca 창이 없으면 launch 가 거부한다(사용자에게 띄워 달라고 한다).
- **플러그인 저장소(PC 목록·비밀번호)는 사용자 것과 같다** — 기존 PC 를 수정·삭제하지 않는다. 이번 실행이 만든 것만 조작·정리한다: 세트 사본 `<레포>\.orca\verify\remote-ps-verify-sets\<run>-*.renewtest` · 올릴 데이터 `remote-ps-verify-<run>` · launch `-Pc` 로 고른 원격PC 작업 폴더 아래 `remote-ps-verify-<run>` · 이름이 `verify-<run>` 으로 시작하는 PC.
- **원격PC(실제 IP·계정)는 증거 밖 문서에 적지 않는다** — 증거 스크린샷·트리에는 사용자의 PC 이름·호스트가 보일 수 있다. 증거는 레포 밖에만 둔다.
- **같은 키(`local.renew-remote-test`)는 한 폴더만 로드된다** — 다른 worktree 에서 launch 하면 그 폴더로 바뀐다. 병렬 체인 워커 둘이 동시에 이 스킬을 돌리지 않는다.
- **launch 뒤 플러그인 폴더의 어떤 파일이든 바꾸면(이 스킬 폴더 포함) Orca 가 플러그인을 다시 읽어 편집기 상태가 처음으로 돌아간다** — 조작 중에는 레포 파일을 고치지 않는다. 고쳤으면 doctor 가 거짓을 내고, cleanup 뒤 launch 를 다시 한다.
- **`orca plugin open --editor` 는 Orca 프로젝트 밖 파일이면 그 폴더를 Orca 프로젝트로 추가한다(삭제 CLI 없음 · 숨기기만 `orca repo hide`)** — 그래서 세트 사본은 늘 같은 폴더 `remote-ps-verify-sets` 에 둔다. 사용자 사이드바에 「remote-ps-verify-sets」 프로젝트 하나가 남는 것은 의도다. 실행마다 다른 폴더를 열지 않는다(2026-11-26 실측 — 실행 폴더마다 프로젝트가 하나씩 늘었다).
- 조작은 `--restore-window` 로 Orca 창을 앞으로 가져와 사용자 포커스를 뺏는다 — Windows 공급자는 배경 입력을 지원하지 않는다(`orca computer capabilities` 의 `input.background: false`). 관찰(`get-app-state`)은 창을 앞으로 가져오지 않는다. Orca 창이 최소화돼 있으면 launch 가 거부한다.

## Launch

```powershell
pwsh -NoProfile -File $H launch -Root "<레포 루트>" [-Run <id>]
```

- `orca plugin dev load <루트>` 로 올리고, 워커 `ping` 이 판(version)을 답할 때까지 기다린다(최대 30초) — 이것이 준비 판정이다.
- 출력의 `run`(기본 `yyyyMMdd-HHmmss`)을 이후 모든 명령의 `-Run` 에 쓴다. `wasLoaded:false` 면 cleanup 이 `dev unload` 까지 한다.
- 실행 기록 `run.json` 에 HEAD·미커밋 목록·플러그인 내용 해시·Orca 창 id 를 남긴다.
- exit 1 + `fingerprint` 가 나오면 승인 필요다(권한·판이 바뀌었을 때). 지문을 사용자에게 보이고 승인받은 뒤 `-Approve <지문>` 으로 다시 launch 한다 — 혼자 승인하지 않는다.
- 편집기를 쓰는 시나리오는 이어서 세트 사본을 연다:

```powershell
pwsh -NoProfile -File $H open-set -Run <id> -Name smoke [-From <.renewtest>]
```

  기본 원본은 `src\domain\fixtures\smoke.renewtest`(명령 4개 · 3번이 일부러 실패)다. 편집기 프레임이 트리에 나타나야 ok 다. 세트 사본이 플러그인 폴더 안(`.orca\verify`)에 생겨 플러그인 내용 해시가 바뀌므로, open-set 은 실행 기록의 해시를 그 뒤 값으로 다시 적는다.
- **대상은 원격PC 뿐이다** — 원격에 쓰는 시나리오(실행·올리기)는 launch 에 `-Pc <pcId>`(`orca plugin dev request <루트> pcs.list` 의 `id`)를 주고, 편집기 대상 콤보가 그 PC 인지 tree.txt 로 확인한 뒤 조작한다. 사용자 원격PC 에 쓰는 시나리오는 사용자가 허락한 PC 에서만 돈다.

## Doctor

```powershell
pwsh -NoProfile -File $H doctor -Run <id>
```

무언가 이상하면 가장 먼저 돌린다. 읽기 전용이다. `checks` 가 모두 참이어야 조작한다:
`cli`(`orca computer capabilities` 가 click 지원을 답한다) · `orcaWindow`(launch 때의 창 id 그대로) · `pluginRunning`(dev·running·재승인 불필요) · `workerPing` · `build-matches-head` · `tree-unchanged-since-launch` · `content-hash-unchanged-since-launch`(launch 뒤 플러그인 폴더가 바뀌어 Orca 가 다시 읽지 않았나 — 빌드 단계가 없는 플러그인이라 「다시 빌드」 대신 이 해시를 본다). 하나라도 거짓이면 cleanup 뒤 launch 를 다시 한다.

## Drive

```powershell
pwsh -NoProfile -File $H act -Run <id> -Name NN-이름 -Steps '<json 배열>' [-Scope editor|window]
```

- **한 호출 = 조작 묶음 → 실제 Orca 창 촬영 1장 → 트리 1개** — `NN-이름.png`·`NN-이름.tree.txt` 가 증거 폴더에 남고 JSON 한 줄(steps 결과·png 경로·크기)이 나온다. 단계가 실패하면 거기서 멈추고 그 시점을 찍는다.
- 요소는 이름·역할로 찾는다(요소 번호는 실행마다 바뀌어 적지 않는다). 역할은 트리의 한글 역할어다: `단추` · `편집` · `콤보 상자` · `확인란` · `전환` · `텍스트` · `목록 항목`.
  - `{"click":{"name":"파일","role":"단추"}}` — 이름이 같은 것이 여럿이면 `"nth":1`, 또는 `"after":"<앞 라벨>"`
  - `{"set":{"role":"편집","after":"원격 경로"},"value":"C:\\RenewTest"}` — 이름 없는 입력칸은 앞 라벨로 집는다. 값은 stdin 으로 넘긴다
  - `{"choose":{"role":"콤보 상자","nth":0},"key":"Up"}` — `<select>` 는 set-value 가 먹지 않는다. 클릭 → 0.4초 → 키 → `Return`. 키는 `Up`·`Down` 이다(2026-11-26 실측 — `Home`·`End` 는 값이 안 바뀐다). 여러 칸 옮기려면 `click` 뒤 `{"key":"Down"}` 을 이어 붙이고 `{"key":"Return"}` 으로 닫는다. 펼친 항목 목록은 트리에 안 나온다 — 값은 닫은 뒤 콤보의 `= 값` 으로 읽는다
  - `{"key":"Return"}` · `{"sleep":500}`
  - `{"wait":"올리기 완료","timeoutMs":60000}` — 범위 안 이름·값에 그 문자열이 나올 때까지(기본 10초)
  - `{"wait":" · part-","shot":true}` — 지나가는 상태(진행 중)는 이것을 마지막 단계로 둔다. 그 문자열을 본 바로 그 관측의 화면이 증거가 된다(따로 다시 찍으면 그 사이에 끝난다)
- `-Scope editor`(기본)는 편집기 iframe(`orca-plugin-frame://…/ui/editor/main.ts`) 안만 본다. 패널은 Orca 창 트리에 평평하게 나오므로 `-Scope window` 에 `after` 로 집는다 — 예 `{"click":{"name":"도움말","role":"단추","after":"원격PC"}}`(Orca 자체에도 「도움말」 단추가 있다).
- 화면을 보지 않고 그림만 필요하면 `shot`(조작 없음 · Orca 창 상태와 무관):

```powershell
pwsh -NoProfile -File $H shot -Run <id> -Name NN-panel -Panel renew -Width 420
pwsh -NoProfile -File $H shot -Run <id> -Name NN-editor -Editor <세트 파일> -Width 1400 -Height 900
```

- 워커만 확인할 때는 `orca plugin dev request <루트> <method> --data '<json>'`(메서드 목록은 `src/worker.ts` 의 `orca.panels.handle`). 사용자 경로 증명을 이것으로 대신하지 않는다.

### 자주 틀리는 옵션

- 2026-11-26 — `orca plugin shot --act` 와 `--scenario` 는 Orca 창이 숨김·최소화일 때만 된다(`orca plugin shot --help`). 사용자가 쓰는 창은 떠 있으므로 상호작용은 `act`(orca computer)로 한다.
- 2026-12-03 — karina-cli 는 이 PC 에 없다(`karina-cli: command not found`). 조작 도구는 `orca computer` 다.
- 2026-12-03 — `orca computer get-app-state --json` 의 값은 `result.snapshot.treeText`·`result.snapshot.disabledElementIndexes`·`result.screenshot.path`(`%TEMP%\orca-computer-use\` 아래 png — 헬퍼가 증거 폴더로 옮긴다)다. `--screenshot-dir`·`--no-state` 옵션은 없다(촬영 생략은 `--no-screenshot`).
- 2026-12-03 — 꺼진 요소는 트리 줄에 `단추 (disabled) 앞으로` 처럼 나온다. 헬퍼는 `(disabled)` 를 이름에서 떼고 tree.txt 에 「· 비활성」 을 붙인다 — 요소를 찾을 때 이름에 `(disabled)` 를 넣지 않는다.
- 2026-12-03 — Orca 탭 줄은 `sortable <파일 이름> 탭 닫기` 이고 그 뒤 첫 `단추 탭 닫기` 가 닫기 단추다(파일을 지운 뒤면 `<파일 이름> deleted 탭 닫기`).
- 2026-11-26 — 편집기 입력칸 set-value 는 `verification: unverified` 로 와도 값이 들어간다 — tree.txt 의 `= 값` 으로 확인한다.
- 2026-12-03 — 편집기 `<button disabled>` 의 꺼짐도 tree.txt 에 「· 비활성」 으로 나온다(실측 `단추 ■ 중지 · 비활성` — karina-cli 때는 안 나왔다). 패널 `IconButton` 의 꺼짐은 아직 재지 않았다 — 거기서는 스크린샷의 흐린 색과 함께 본다.

## Evidence

- 위치: `%TEMP%\karina-plugin\verify\remote-ps\<run>\` — 레포 밖. 앞 실행 폴더는 지우지 않는다(세션 시작 정리가 기한으로 지운다).
- 이름은 `NN-` 순번으로 조작 순서를 보인다. 한 장은 Orca 창 전체(`orca computer get-app-state` 촬영)다.
- 조작 전·후를 함께 남긴다 — 마지막 화면만으로는 증명이 아니다. 판정은 스크린샷을 Read 로 한 번 열어 통과 조건과 대조하고, 글자는 `tree.txt` 로 확인한다.
- 부수 효과는 앱 밖에서 다시 읽는다 — 원격PC 올리기는 `orca plugin dev request <루트> files.list --data '{"pcId":"<pcId>","path":"<workDir>\\remote-ps-verify-<run>"}'` 의 파일 수·크기, 실행은 결과 폴더의 `run.json`, PC 추가는 `orca plugin dev request <루트> pcs.list`.
- 시험 데이터: `make-data -Run <id> [-Count 1500] [-SizeKB 64]` 가 `<증거>\data\remote-ps-verify-<run>\`(part-NNN.bin · `sub\note.txt` · 빈 폴더 `empty`)를 만든다. 진행 중 상태를 찍으려면 작은 파일을 많이(1500×64KB) 쓴다 — 개발PC 대상은 300MB 도 몇 초에 끝난다.

## Cleanup

```powershell
pwsh -NoProfile -File $H cleanup -Run <id> [-DryRun]
```

이번 실행이 만든 것만 이 순서로 내린다: 세트 사본의 편집기 탭 닫기(탭의 「탭 닫기」 단추) → 세트 사본 파일(폴더 `remote-ps-verify-sets` 는 남긴다) → 시험 데이터 → launch `-Pc` 원격PC 작업 폴더의 `remote-ps-verify-<run>`(워커 `files.remove`) → `verify-<run>*` PC(`pcs.remove`) → launch 전에 로드돼 있지 않았으면 `dev unload`. 폴더가 「사용 중」이면 0.6초 간격으로 5번 다시 지운다. 증거(png·tree.txt·run.json)는 남는다 — 출력 `evidenceFiles` 로 확인한다. 실패한 시도마다 돌린다.

## 변경 검증

- **계획의 `**화면**` 줄이 입력으로 오면** 그 시나리오만 그대로 조작한다: launch → doctor → (편집기면 open-set) → `act` 로 시나리오 단계 → 스크린샷 이름은 그 줄이 정한 이름(없으면 `NN-<기능>-<상태>`) → 판정 전에 스크린샷을 Read 로 한 번 열어 통과 조건과 대조 → cleanup.
- **입력이 없으면** 바뀐 파일을 `features/README.md` 색인의 「닿는 코드」 열로 맞춰 기능을 고르고, 고른 기능 파일의 **모든 진입 경로**를 조작한다. 화면을 그리는 파일(`ui/*`)이 바뀌었는데 색인에 없으면 지도 공백이다 — 기능 파일을 더해 조작한다. 화면을 그리지 않는 파일(예 `setup/*.ps1`)만 바뀌었으면 어느 기능에도 닿지 않는다고 근거와 함께 적는다.
- 원격PC 가 필요한 경로(WinRM·SSH)는 사용자의 원격PC 가 켜져 있어야 한다. 없으면 그 경로를 실패로 보고하고 이유를 적는다 — 플러그인에 개발PC 대상은 없다.

## 기능 지도

`features/README.md` — 기능마다 진입 경로·조작·증명이 있다. 조작 전에 색인을 읽는다.
