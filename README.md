# secops-agent

역할(role)과 스킬(skill)을 끼워 쓰는 독립 에이전트 실행기입니다. 모델 호출, 도구 실행, 부모·자식 위임, 대화 저장과 명시적 재개를 외부 에이전트 프레임워크 없이 직접 수행합니다. 대기 중에는 모델을 호출하지 않습니다.

A standalone, provider-agnostic agent host with pluggable roles and skills, explicit execution permissions, durable task journals and crash-safe recovery. It ships a software-development package and a source-code security assessment package.

- **공급자 중립**: OpenAI 호환 Chat Completions, OpenAI Responses, Anthropic Messages (SSE + 함수 도구 호출)
- **명시적 권한**: 읽기/쓰기 루트, 셸은 기본 비활성, 도구별 정책
- **복구 가능한 기록**: 도구 호출을 실행 전에 기록하고, 결과가 없는 호출은 "알 수 없음"으로 보존해 재실행하지 않음
- **패키지 구조**: 실행 기반(`agent-host`, `agent-runtime`)과 업무 패키지(`packages/*`) 분리
- **실행 방식**: CLI(`run`/`continue`/`chat`), 인증 HTTP API + SSE(`serve`), Docker

## 빠른 시작

Node.js 22.19 이상이 필요합니다.

```bash
npm ci --ignore-scripts
npm run setup          # .env_template → .env, config.example.json → .pentest-agent.json
```

1. `.env`의 샘플값을 실제 값으로 바꿉니다. 최소한 설정 파일의 `apiKeyEnv`가 가리키는 키(기본 `OPENAI_API_KEY`)가 필요합니다.
2. `.pentest-agent.json`의 `provider.model`을 사용할 모델 ID로 바꿉니다.

```bash
npm run agent -- doctor --config .pentest-agent.json     # 설정 검증 (모델 호출 없음)
npm run agent -- list   --config .pentest-agent.json     # 설치된 역할 확인
npm run agent -- chat   --config .pentest-agent.json     # 대화형 실행
```

`npm run agent`는 `.env`를 자동으로 읽습니다(`node --env-file-if-exists=.env`). `.env`는 Git에 포함되지 않습니다.

### 단발 실행과 후속 요청

```bash
npm run agent -- run --config .pentest-agent.json --id audit-1 --agent explorer \
  --prompt 'src를 읽고 구조와 미확인 부분을 설명해줘'
npm run agent -- continue --config .pentest-agent.json --id audit-1 --request-id followup-1 \
  --prompt '앞에서 찾은 진입점을 더 확인해줘'
npm run agent -- inspect --id audit-1
```

같은 작업 ID·입력은 저장된 결과를 재사용하며 모델을 다시 호출하지 않습니다. 후속 요청에는 새 request ID를 사용합니다.

## 환경 변수

모든 비밀값은 환경 변수로만 전달하며 설정 파일에는 변수 **이름**만 적습니다. 전체 목록과 샘플값은 [`.env_template`](.env_template)에 있습니다.

| 변수 | 용도 | 필요 시점 |
|---|---|---|
| `OPENAI_API_KEY` | OpenAI 호환 공급자 키 | 설정의 `apiKeyEnv`가 가리킬 때 |
| `ANTHROPIC_API_KEY` | Anthropic 공급자 키 | 설정의 `apiKeyEnv`가 가리킬 때 |
| `PENTEST_AGENT_API_TOKEN` | HTTP 서비스 호출자 토큰 (32자 이상) | `serve` 사용 시 |
| `CONFLUENCE_AUTHORIZATION`, `DOCUMENT_EXPORT_TOKEN` | 지식 소스 수집 예시 | `knowledge:sources` 사용 시 |

모델 키와 도구 연결 키는 같은 변수를 공유할 수 없습니다(`SHARED_CREDENTIAL_DENIED`).

## 설정

| 파일 | 내용 |
|---|---|
| [`config.example.json`](config.example.json) | 단일 모델 설정 |
| [`config.multi-model.example.json`](config.multi-model.example.json) | `schemaVersion: 2` 다중 모델·역할별 라우팅 |
| [`server.example.json`](server.example.json) | HTTP 서비스: workspace, 호출자 권한, 토큰 변수 |
| [`knowledge.sources.example.yaml`](knowledge.sources.example.yaml) | RAG 원본 소스 등록 예시 |

Anthropic 예시:

```json
{
  "provider": {
    "protocol": "anthropic",
    "model": "YOUR_MODEL_ID",
    "apiKeyEnv": "ANTHROPIC_API_KEY",
    "maxTokens": 8192,
    "timeoutMs": 180000
  },
  "thinking": "off",
  "permissions": { "allowShell": false }
}
```

- `baseUrl`은 HTTPS를 사용합니다. 로컬 서버는 루프백 HTTP와 `anonymous: true`를 명시할 수 있습니다. 리디렉션·자동 재시도·모델 폴백은 하지 않습니다.
- 파일 읽기는 workspace·번들 참조자료·`permissions.readRoots` 안에서만 허용합니다. 쓰기 기본값은 대상 밖의 artifacts 경로이며, 소스 수정이 필요하면 `permissions.writeRoots`를 명시합니다.
- `bash` 도구는 `permissions.allowShell: true`일 때만 노출되며 OS 사용자 권한으로 실행됩니다. 파일 루트 제한을 셸 샌드박스로 간주하지 마세요.
- `provider.prices`를 지정하면 비용 추정치를 남깁니다. 단가가 없으면 비용은 `null`이고 사용량 원본은 보존합니다.

### 패키지 선택

| `packages` | 구성 |
|---|---|
| 생략 또는 `["dev-agents", "pen-agent"]` | 역할 7개, 스킬 10개 |
| `["dev-agents"]` | 개발 보조 역할 3개 (explorer, worker, reviewer) |
| `["pen-agent"]` | 보안 진단 역할 4개 (va-auditor, verifier, pentester, reporter), 스킬 10개 |
| `[]` | 기본 assistant만. 신뢰한 외부 `plugins`·`skillDirectories` 추가 가능 |

프로젝트의 `AGENTS.md`와 설정의 추가 플러그인·스킬은 `--trust-project`를 명시해야 로드됩니다. 대상 소스의 지침을 자동으로 신뢰하지 않습니다.

## HTTP 서비스

```bash
npm run agent -- serve --config server.example.json
npm run agent -- chat --connect http://127.0.0.1:8080 --workspace audit --token-env PENTEST_AGENT_API_TOKEN
```

- `GET /health/live`, `GET /health/ready`: 인증 없는 상태 확인
- `/v1/*`: Bearer 토큰 인증 API (접수, 입력 대기, 취소, 복구, SSE 이벤트, 산출물 다운로드). 명세는 [docs/agent-service-spec.md](docs/agent-service-spec.md)를 참고하세요.
- 루프백 밖에서 수신하려면 HTTPS 역방향 프록시를 두고 `listen.tlsTerminated: true`를 명시해야 합니다.

## Docker

```bash
cp .env_template .env    # 값 수정
mkdir -p workspace       # 분석 대상을 넣을 디렉터리 (읽기 전용 마운트)
docker compose up --build
curl -s http://127.0.0.1:8080/health/ready
```

- 이미지는 [`docker/server.json`](docker/server.json)과 [`docker/workspace.json`](docker/workspace.json)으로 `serve`를 실행합니다. 모델 ID는 `docker/workspace.json`에서 바꿉니다.
- 상태는 `agent-state` 볼륨(`/data`)에 저장됩니다.
- 컨테이너는 `0.0.0.0`에서 수신하지만 포트는 호스트 루프백(`127.0.0.1:8080`)에만 공개합니다. 외부에 노출하려면 앞단에 TLS 프록시를 두세요.

## 구조

```text
agent-host/              CLI·설정·신뢰·부모/자식 연결·HTTP 서비스
agent-runtime/           공통 위임·기록·스킬·실행 계약
  native/                HTTP 공급자·도구·세션 journal
packages/dev-agents/     개발 보조: explorer / worker / reviewer
packages/pen-agent/      소스 코드 보안 진단 역할 4개·스킬 10개·방법론 참조자료
packages/agent-protocol/ API 요청·오류·위임 신원·민감정보 전달 계약
packages/agent-client/   HTTP 서비스 클라이언트
packages/agent-knowledge/ RAG 검색·원문 계약과 소스 수집기
docker/                  컨테이너 실행 설정
tests/                   로컬 fixture 기반 테스트
```

`pen-agent`의 방법론과 참조자료는 [code-pentester](https://github.com/ch015/code-pentester)에서 가져왔으며, 원본 출처와 해시는 [`packages/pen-agent/provenance.json`](packages/pen-agent/provenance.json)에 기록합니다.

## 검증

```bash
npm run typecheck
npm test
```

테스트는 로컬 fixture, 루프백 모의 API, 프로세스 강제 종료와 로컬 정적 스캐너만 사용합니다. 실제 모델·실제 대상·DB는 사용하지 않습니다. Semgrep/ast-grep이 없으면 해당 통합 테스트는 skip으로 표시됩니다.

## 범위와 한계

- 보고서는 초안이며 원본 방법론의 공식 완료를 선언하지 않습니다. 미확인 주장은 확인된 취약점이 아닙니다.
- 모든 외부 효과의 exactly-once 실행이나 분산 워크플로 복구를 보장하지 않습니다.
- A2A·Slack·Telegram·Teams 채널은 이 저장소에 포함되어 있지 않습니다(A2A를 켜면 기동을 거부합니다).
- 허가받지 않은 대상에 대한 진단·침투 테스트에 사용하지 마세요.

## 라이선스

[MIT](LICENSE). 연구·학습 목적의 공개 프로젝트입니다. 포함된 서드파티 자료는 [NOTICE](NOTICE)를 참고하세요.
