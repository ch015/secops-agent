# Pi 의존성 제거 기록

기준일: 2026-10-28. 이전 기반은 Pi v1.1.0 / `abe508e1b89912adde45528136c3221eb69acdd7`이었다. 먼저 위임 코어와 Pi 어댑터를 분리했고, 이후 사용자의 목표 모드 요청에 따라 독립 실행기를 구현했다.

## 완료한 교체

| 이전 의존 지점 | 독립 구현 |
|---|---|
| Pi CLI / pi-test.sh | `agent-host/cli.ts`: chat, run, continue, list, inspect, skills, doctor |
| createAgentSession / Agent loop | `native/session.ts`: 모델·도구 실행 루프와 기존 SessionBackend 계약 |
| SessionManager JSONL | `native/journal.ts`: 파일 기반 대화·호출·결과·사용량 append/fsync |
| ModelRuntime / provider registry | `native/provider.ts`: OpenAI 호환 Chat Completions, Anthropic Messages SSE |
| Pi 자격 증명/구독 로그인 | 명시한 환경 변수 API 키. OAuth·Pi credential 파일은 자동 사용/이관하지 않음 |
| 부모 Pi 파일·셸 도구 | `native/tools.ts`: 경로·입력 검증, 선택적 셸, 취소·시간/출력 제한 |
| Pi 확장·역할 등록 | `plugin.ts`, 순수 역할 정의, 신뢰된 모듈 로더. 자식 recursive control 거부 |
| Pi 스킬·문맥 로딩 | 번들 스킬 발견, `/skill:` 해석, 명시적으로 신뢰한 프로젝트 AGENTS/추가 스킬 |
| Pi 타입 검사/설치 | 루트 TypeScript·Node 타입·Ajv·YAML의 정확한 버전과 package-lock |
| Pi 통합 테스트 | 독립 코어·네이티브 세션·로컬 HTTP·CLI·SIGKILL·독립 설치 검증 |
| upstream submodule | Git 참조와 .gitmodules 제거. 2026-10-29 사용자 요청으로 로컬 checkout·구 모델 캐시와 남은 submodule 설정도 정리 |

개발/보안 역할 7개, 스킬 10개, 기존 범위 manifest·정적 스캔 계약을 유지한다. 역할 패키지는 `dev-agents`와 `pen-agent`, 스킬 이름은 `pen-agent`/`pen-agent-*`다. resources 스냅샷·provenance·형제 프로젝트는 변경하지 않았다. 기존 Pi 확장 코드는 위 독립 구현으로 교체했으며, 추론 루프를 Pi에서 복사하거나 Pi 패키지를 재배포하지 않는다. 이전 기반의 출처는 [Pi 공식 저장소](https://github.com/earendil-works/pi)다. 삭제한 checkout의 원본 [MIT 고지](licenses/pi-MIT.txt)는 보존했으며, 로컬 Git 이력과 기존 진단 기록도 유지했다.

Pi extension API를 계속 사용하는 방식으로는 사용자 목표인 실행/개발 의존성 제거를 달성할 수 없으므로 독립 backend로 교체했다. 새로운 위임 상태 머신·finding 원장·검토 루프는 만들지 않았다.

## 기록 보존

- 기존 `task.json` version 1은 backend 필드가 없으면 Pi로 해석한다. `list`/`inspect`는 모델과 설정 없이 기록을 읽을 수 있다(`inspect`는 프로젝트 설정도 읽지 않음).
- 기존 JSONL·완료 결과·미완료 이력·사용량·임의 추가 필드를 일괄 변환하거나 삭제하지 않는다. 새 엔진은 Pi 대화를 열거나 후속 실행하지 않는다.
- 새 작업은 version 2/backend `native-v1`이다. 같은 요청은 저장된 결과를 재사용한다. 후속 요청에는 새 request ID와 원래 모델·프롬프트·도구·권한이 필요하다.
- 이전 작업을 이어 평가하려면 원본 기록을 먼저 읽고 **새 작업 ID에 필요한 근거를 명시적으로 전달**한다. 이전 기록 경로와 출처를 남기고, 확인하지 않은 작업/취약점/사용량을 완료·확정으로 바꾸지 않는다. 자동 대화 변환기는 제공하지 않는다.
- 도구 호출은 효과 전에 기록하고, 중단 시 결과 없는 호출에는 명시적 후속 요청 때 `UNKNOWN` 결과를 추가한다. 원본 호출을 replay하지 않는다. 원본 transcript prefix와 완료 작업 파일은 보존한다.
- 손상/잘린 journal을 자동으로 잘라내거나 새 대화로 교체하지 않는다. 원본을 보존한 상태에서 원인과 실제 효과를 확인해야 한다.

예전 Pi 작업 디렉터리를 알고 있을 때:

```bash
npm run agent -- inspect --store /absolute/old/delegates/parent-id --id old-task
```

## 실제 지원 범위

이 구현은 텍스트 대화·함수 도구 호출·부모/자식 위임과 명시적 재개를 제공한다. 후속 개선으로 공통 실행 서비스·영속 큐·인증 HTTP/SSE·MCP와 CLI 모델 선택을 추가했다. Pi 전체 TUI, OAuth 구독 로그인, 이미지 입력, 자동 압축과 Pi의 다른 공급자는 이식하지 않았다. 프로세스 재시작을 관리하는 운영 supervisor와 분산 큐도 별도 운영 범위다. 단계별 검증은 [구현 진행 기록](implementation-status.md)을 따른다.

## 모델 선택 UI의 제한된 재사용 (2026-10-29)

사용자 요청으로 이전 고정 커밋 `abe508e1b89912adde45528136c3221eb69acdd7`의 선택기 코드를 검토하고 필요한 부분을 추출했다. Pi extension API로 연결하면 제거한 Pi 실행 의존성이 다시 필요하므로, 자체 CLI의 선택 결과를 공통 서비스에 전달하는 어댑터로 바꿨다. Pi 런타임·npm 패키지·submodule 의존성은 추가하지 않았다.

- `packages/tui/src/fuzzy.ts`의 검색 로직은 [fuzzy.ts](../agent-host/ui/fuzzy.ts)에 출처 주석만 추가해 그대로 보존했다.
- `packages/coding-agent/src/modes/interactive/components/model-selector.ts`의 현재/기본 모델 정렬, 검색 시 첫 결과 선택, 방향키 순환을 [model-selector.ts](../agent-host/ui/model-selector.ts)에 추출했다. `model-search.ts`의 공급자 우선 검색에는 자체 별칭을 추가했다.
- Pi의 Container/Input/테마/키 설정·ModelRuntime·자동 카탈로그 갱신은 연결하지 않았다. Node 터미널 입력을 사용하며 허용된 설정 목록만 표시한다. 검색·선택·Esc 취소는 추론을 호출하지 않는다. 비TTY는 JSON 목록과 `/model <별칭>`을 안내한다.
- 원본 파일 경로·SHA-256과 변형 범위는 [pi-provenance.json](../agent-host/ui/pi-provenance.json), 라이선스는 기존 [MIT 고지](licenses/pi-MIT.txt)에 보존한다. 소스 배포에도 이 고지를 포함한다. 다른 resources/provenance는 변경하지 않았다.

역할별 배정, 문맥을 보존하는 모델 구간 연결, 원격 CLI와 인증은 자체 서비스의 기능이다. 메뉴만 복사해서 이 실행 계약까지 구현됐다고 간주하지 않는다.

모델 선택과 해당 모델의 reasoning/tool API 지원은 명시적 설정이다. `thinking: off`는 추가 reasoning 파라미터를 보내지 않는다. 요청별 단가가 설정되면 비용을 추정하며, 없으면 `null`이다. 공급자 영수증이 없거나 비정상이면 원본 근거를 보존하고 `usageComplete`를 false로 둔다. 실제 공급자 인증·모델 품질·청구 금액은 로컬 테스트로 입증하지 않았다.

기본 파일 도구는 경로 권한을 검사한다. 셸을 켜면 OS 사용자 권한으로 실행되며, 경로 필터는 OS 샌드박스가 아니다. 자식의 도구/신뢰 경계는 유지하지만 원본 CH015의 봉인 원장과 호스트 훅을 구현했다는 뜻은 아니다. 현재 도메인 지원 범위는 [실행 계약](../packages/pen-agent/runtime.md)을 따른다.

## 검증 계약과 근거

- 핵심: 결과 재사용·후속 이력·설정 고정·backend 전환 거부·취소·동시 실행/턴/유휴 제한.
- 실행: 도구 호출의 사전 기록·스키마/권한 거부·소스/산출물 분리·링크 탈출 거부·셸 취소.
- 공급자: 로컬 SSE 서버의 분할 UTF-8/JSON 도구 인자, 서명된 Anthropic thinking, raw usage, HTTP/스트림 오류·잘림·리디렉션·타임아웃·익명 인증 분리.
- 종단: 실제 CLI 프로세스→로컬 HTTP→부모→독립 자식→파일 읽기→보고서 초안→후속 요청. 재사용 시 추가 모델 요청 없음.
- 복구: 도구 효과 직후와 결과 기록 전 SIGKILL 후 새 프로세스로 재개. 완료 기록과 원본 transcript prefix 보존, 효과 재실행 없음.
- 설치: upstream과 기존 node_modules 없는 별도 소스 디렉터리에서 캐시 기반 `npm ci --ignore-scripts --offline`, 독립 타입 검사와 CLI/HTTP/복구/스킬 테스트.
- 회귀: 기존 manifest 제외/미처리·정적 스캐너·참조 경로·resources 해시.

실제 공급자·실제 진단 대상·DB·네트워크 룰 레지스트리는 사용하지 않았다. 독립 설치는 별도 소스 디렉터리에서 실행하는 배포 방식이다. Node의 node_modules 내 TypeScript 직접 실행 제한 때문에 npm 전역 패키지 배포를 제공한다고 주장하지 않는다.

프로토콜 구현은 [OpenAI Chat Completions API](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create), [OpenAI 스트리밍 이벤트](https://developers.openai.com/api/reference/resources/chat/subresources/completions/streaming-events), [Anthropic 스트리밍](https://platform.claude.com/docs/en/build-with-claude/streaming), [Anthropic thinking 설정](https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost)을 확인했다. 스키마 검사는 [Ajv](https://ajv.js.org/guide/getting-started.html), 스킬 frontmatter는 [YAML](https://eemeli.org/yaml/)을 사용한다.
