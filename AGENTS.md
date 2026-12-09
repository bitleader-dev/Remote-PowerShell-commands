# AGENTS.md — Agent Guide

## Build & Test
- **Build**: 없음 — Orca 가 로드할 때 `.ts`/`.tsx` 를 변환한다   - **Run (개발)**: `orca plugin dev load . --approve <지문>` (지문은 `orca plugin dev load . --json` 의 `error.data.approvalFingerprint` · 끝나면 `orca plugin dev unload .`)   - **Test**: `orca plugin validate . ; orca plugin test . ; orca plugin check .`
- **Run (워커 요청)**: `orca plugin dev request . <method> --data '<json>'` (Run (개발) 로드 뒤)
- **Screenshot (화면 확인)**: `orca plugin shot . --editor <file> [--act '<json>'] --width <px> --height <px> --out <png>` · `orca plugin shot . --scenario <name> --width <px> --out <png>` · `orca plugin shot local.remote-ps --panel remote-ps --width <px> --act '<json>' --out <png>` (`--act`·`--scenario` 는 Orca 창이 숨김·최소화일 때만 · `--scenario` 는 `--act` 불가 · `--editor`·`--panel` 은 Run (개발) 로드 뒤) · 실제 Orca 창 조작(입력·진행 중 상태 확인): `orca computer get-app-state|click|set-value --app orca --window-id <id> --json`
- **Lint/Format**: 없음
- **Release**: `orca-plugin.json` 의 `version` 과 같은 태그 `vX.Y.Z` 를 달아 push (`orca plugin install` 은 최신 `vX.Y.Z` 태그를 설치한다) — Orca 카탈로그에는 올리지 않는다
- **Verify (앱 조작)**: .claude/skills/verify-remote-ps/
- **UI 경로**: `ui/*`
> ⚠️ Build/Test가 비면 `karina:implement`의 검증이 무의미해진다.

## 데이터 접근
- **DB/스토어**: 없음 — Orca `storage:own`·`secrets:own`(PC 목록·비밀번호)
- **접속**: 원격PC 비밀번호는 `secrets:own` 에만 둔다

## 산출물·파일 관리
- **빌드 산출물**: 없음 / **런타임 생성물**: 결과 폴더 설정 `resultsDir`(기본 `%LOCALAPPDATA%\RemotePs\results`) / **임시·캐시**: `.orca/`(타입·촬영)

## Conventions
- **아키텍처**: 3계층 — src/domain(세트 모델·실행기·판정, Node·Orca·PowerShell 미참조) ← src/infra(PowerShell 브리지·WinRM·SSH·파일·로그·저장소) ← src/worker.ts·ui/(Orca 배선·화면). 의존은 이 방향만
- **인코딩**: UTF-8(BOM 없음), `.ps1` 은 UTF-8 BOM(Windows PowerShell 5.1 한글 처리) / **줄바꿈**: LF(`.gitattributes`) / **주석 언어**: 한글 / **테스트 위치**: 대상 파일 옆 `*.test.ts(x)`

## DO NOT
- 실제 IP·계정·비밀번호를 코드·문서·plan·샘플 세트에 기록
- 비밀번호를 명령줄·환경변수·로그·결과 파일에 쓰기 (브리지 stdin 으로만)
- `.orca/`·결과 폴더·`*.zip` 커밋
- 검증 스크립트에 평문 자격증명·콘솔 은폐 인자
- PC 의 실행 정책을 영구 변경 — `setup/` 스크립트만 한다. 브리지·래퍼 프로세스 기동 인자 `-ExecutionPolicy Bypass` 는 허용(그 프로세스에만 적용)

## OS/플랫폼
- Windows 전용 · Orca `>=1.4.259` · 원격 연결 WinRM(PSRemoting) 또는 SSH(pwsh 7)
