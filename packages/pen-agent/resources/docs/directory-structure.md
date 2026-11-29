# CH015 디렉토리 구조

현재 소스와 설치형 runtime의 주요 경로를 구분한 지도다 (2026-09-22).
새 실행 산출물은 이 소스 트리와 타겟 밖에 보관한다. 위치·DB·보고서는 [분석 저장소](analysis-storage.md)를 따른다.
설치 패키지는 `scripts/install/package.cjs`의 명시적 목록으로 구성하며,
아래 legacy/계획/이력 경로가 전부 runtime에 포함되는 것은 아니다.

```
ch015/
├── agents/                          # 에이전트 정의
│   ├── ciso.md                      #   CISO — 전체 보안 조직 총괄, 최종 리스크 판단
│   ├── offsec/                      #   OffSec Division
│   │   ├── offsec-lead.md           #     OffSec Lead — VA/Pentest/Verify 오케스트레이션
│   │   ├── va-auditor.md            #     VA Auditor — 8차원 취약점 진단
│   │   ├── pentester.md             #     Pentester — 공격 체인 구성 및 POC 생성
│   │   └── verifier.md              #     Verifier — 독립 검증 및 이의 제기
│   └── review/                      #   Review Division
│       └── review-lead.md           #     Review Lead — PRD/기획서 기반 보안 의견서·검토서
│
├── ch015-system/                    # 시스템 공통 규칙
│   └── CH015.md                     #   전 에이전트 공통 행동 규칙 (PI 방어, 출력 규칙 등)
│
├── ch015.config.json                # 중앙 설정 (예산, 스코어링, 피드백 루프 등)
│
├── docs/                            # 공개 문서
│   ├── README.md                    #   현재 가이드/과거 검증 기록 안내 (checkout용)
│   ├── installation.md              #   Claude/Codex 설치·제거·재설치·구형 등록 이전
│   ├── agent-runtime-env.md         #   AGENT_* 런타임 환경변수 단일 소스 문서
│   ├── ast-mode-setup.md            #   AST 분석 모드 설치/설정 가이드
│   ├── analysis-contract.md         #   분석 상태·증거·reasoning v3·리포트 판정 기준
│   ├── analysis-reliability-improvements-2026-09-04.md # 구현·검증 기록 및 남은 과제
│   ├── configuration-guide.md       #   ch015.config.json 설정 가이드
│   ├── instruction-layout.md        #   단계별 지침 분리·로딩·복구·검증 범위
│   ├── directory-structure.md       #   디렉토리 구조 설명 (이 문서)
│   └── internal-reports/            #   내부 보고 자료
│
├── commands/                        # 사용자 명령 정의 (/ch015:va, /ch015:pentest, /ch015:verify 등)
│   ├── va.md                        #   취약점 진단 명령
│   ├── pentest.md                   #   모의해킹 명령
│   ├── verify.md                    #   독립 검증 명령
│   ├── run.md                       #   CISO 지시 (전체 파이프라인)
│   ├── report.md                    #   보고서 생성
│   ├── status.md                    #   진행 상태 조회
│   ├── fix.md                       #   취약점 수정 가이드
│   ├── redteam.md                   #   레드팀 시뮬레이션
│   ├── compliance.md                #   컴플라이언스 검증
│   └── feedback.md                  #   보안 설계 리뷰/상담
│
├── skills/                          # 스킬 정의 (조건부 로딩)
│   └── ch015/
│       ├── instruction-routes.json  #   분리 참조 목록 (프로파일/회귀 검사)
│       ├── SKILL.md                 #   Codex 스킬 엔트리포인트
│       ├── common/                  #   공통 스킬
│       │   ├── offsec-lead/          #     Lead 단계별 상세 지침 (에이전트 정의 아님)
│       │   ├── recon/               #     기술/도메인/엔드포인트/검증 상세
│       │   ├── parallel-analysis/   #     분해/독립 분석/교차 검증/Verify 상세
│       │   ├── recon.md             #     Recon — 프로젝트 탐색 및 자산 식별
│       │   ├── context-loading.md   #     컨텍스트 로딩 프로토콜
│       │   ├── project-scanner.md   #     프로젝트 스캐너
│       │   ├── taint-analysis.md    #     오염 분석
│       │   ├── evidence-verification.md  #  증거 검증 프로토콜
│       │   ├── compensating-control.md   #  보상 제어 평가
│       │   ├── parallel-analysis.md #     병렬 분석 프로토콜
│       │   └── large-scale-flow.md  #     대규모 프로젝트 3-Tier 스캐닝
│       ├── offsec/
│       │   ├── va/                  #   VA 스킬
│       │   │   ├── SKILL.md         #     VA 핵심 스킬 (8차원 분석 + 6단계 영향 분석)
│       │   │   ├── references/      #     VA Phase별 지침 (진입점 표에서 선택 Read)
│       │   │   ├── depth/           #     보편 원칙 심층 분석 모듈 7종
│       │   │   ├── principles/      #     벤더-불문 원칙 모듈 4종 (RLS, OAuth, Webhook, BaaS)
│       │   │   ├── checklists/      #     도메인별 체크리스트 (API, Web, DB, Native)
│       │   │   ├── deep-analysis.md #     심층 분석 공통
│       │   │   ├── concurrency.md   #     동시성 분석
│       │   │   ├── supply-chain.md  #     공급망 분석
│       │   │   ├── compliance.md    #     컴플라이언스 매핑
│       │   │   └── regulatory.md    #     규제 프레임워크
│       │   ├── pentest/
│       │   │   ├── references/      #     POC/라이브/라우팅/보고 상세
│       │   │   └── SKILL.md         #   Pentest 스킬 (시나리오 공격 + Phase 6.0 Sweep)
│       │   ├── redteam/
│       │   │   ├── references/      #     인프라/공격 표면/Detection 상세
│       │   │   └── SKILL.md         #   Red Team 스킬
│       │   └── verifier/
│       │       ├── references/      #     Verifier Phase별 지침 (봉인 불변식 유지)
│       │       └── SKILL.md         #   Verifier 스킬 (Autonomous First + 5단계 검증)
│       ├── review/
│       │   └── feedback/            #   보안 설계 리뷰/상담
│       │       ├── SKILL.md         #     모드/범위/필수 규칙 진입점
│       │       └── references/     #     Opinion/Review/Consultation 상세
│
├── hooks/                           # Claude/Codex 런타임 훅
│   ├── hooks.json                   #   기존 훅 정의; 새 CLI 설치는 scripts/install/adapters.cjs의 bridge 등록 사용
│   ├── session-start.js             #   세션 시작 시 환경 구성
│   ├── pre-tool-use.js              #   도구 호출 전 검증 (Invariant I1~I4 강제)
│   ├── report-gate-hook.js          #   보고서 Write/Edit 직전 게이트 배선 (PreToolUse)
│   ├── report-gate.js               #   분류 완결성/ledger 정합성 게이트 로직
│   ├── post-phase.js                #   페이즈 종료 로깅 및 예산 추적
│   ├── agent-wrapper.js             #   에이전트 세션 래퍼
│   ├── budget-tracker.js            #   토큰/비용 예산 관리
│   ├── verify-invariants.js         #   Verifier 불변 규칙 검증
│   ├── on-finding.js                #   Finding 발견 시 환경 변수 설정
│   ├── on-stop.js                   #   세션 종료 진단 요약
│   ├── user-prompt.js               #   명령어 감지 및 라우팅
│   └── test/                        #   훅 테스트
│
├── harness/                         # 평가 및 실행 하네스
│   ├── config.yaml                  #   하네스 설정
│   ├── eval/                        #   평가 도구
│   │   ├── scorer.js                #     스코어링 엔진
│   │   ├── evidence-verifier.js     #     증거 검증기
│   │   ├── ab-test.js               #     A/B 테스트
│   │   ├── deployment-gates.yaml    #     배포 게이트 정의
│   │   └── datasets/labeled/        #     레이블 데이터셋
│   ├── exec/                        #   실행 엔진
│   │   ├── runner.js                #     실행 러너
│   │   ├── runner.test.js           #     러너 통합 테스트
│   │   └── state-manager.js         #     상태 관리
│   └── test/                        #   하네스 테스트
│       ├── fixtures/va/             #     VA 테스트 픽스처
│       └── prompt-injection/        #     프롬프트 인젝션 테스트
│
├── lib/                             # 공유 라이브러리
│   ├── common.js                    #   공통 유틸리티
│   ├── core/                        #   코어 모듈
│   │   ├── config.js                #     설정 로더
│   │   ├── io.js                    #     입출력 헬퍼
│   │   └── platform.js              #     플랫폼 경로 유틸
│   └── ch015/                       #   CH015 전용 모듈
│       ├── finding.js               #     Finding 생성 및 관리
│       ├── scoring.js               #     BIS 스코어링
│       ├── evidence.js              #     증거 검증
│       ├── feedback.js              #     피드백 루프
│       ├── candidate-ledger.js      #     raw 후보 분류 + reasoning v3 구조 검증
│       ├── autonomous-state.js      #     R0.5 초안 확정·최종 파일/해시 영수증
│       ├── publication-inputs.js    #     발행 입력 라운드·그룹·해시 선택
│       ├── publication.js           #     능동 최종 게이트·발행 영수증
│       ├── interim-status.js        #     점수 없는 PARTIAL 상태 기록
│       ├── run-paths.js             #     외부 실행·정체성·보고서 경로
│       ├── storage/                 #     SQLite 저장과 복구
│       │   ├── state-store.js       #       schema·트랜잭션·recovery spool
│       │   ├── artifact-io.js       #       논리 산출물/legacy 파일 어댑터
│       │   ├── source-snapshots.js  #       코드 snapshot·diff 근거
│       │   ├── finding-store.js    #       관측·동일성 검토·outbox·receipt
│       │   └── import-legacy.js    #       기존 파일 실행 가져오기
│       ├── source-manifest.js       #     공통 소스 탐색 + v2 파일별 내용 해시
│       ├── context-profiler.js      #     컨텍스트 프로파일러
│       ├── recon-cache.js           #     Recon 캐시 관리
│       ├── ast/                     #     AST 구조·후보 추출 (18 parser targets, 판단은 검증 후)
│       │   ├── context-builder.js   #       schema v2 + analysis_health + source_inventory
│       │   ├── evidence-packets.js  #       근거 발췌·해시·검증 질문 패킷
│       │   └── test/               #       언어/흐름/후보 + security-regressions.test.js
│       └── test/                    #     라이브러리 단위 테스트
│
├── mcp-server/                      # MCP 서버 (외부 연동)
│   ├── index.js                     #   서버 엔트리포인트
│   ├── config.js                    #   MCP 설정
│   ├── lib/http.js                  #   HTTP 클라이언트 (보안 하드닝)
│   ├── tools/                       #   MCP 도구 (Confluence, Jira, Slack)
│   └── test/                        #   MCP 테스트
│
├── knowledge-base/                  # 지식 베이스
│   ├── tier1-dimensions/            #   8대 보안 아키텍처 차원
│   ├── tier2-overlays/              #   도메인별 오버레이
│   ├── standards/                   #   표준/규제 근거
│   ├── conventions/                 #   조직 컨벤션 (finding-id-naming 등)
│   ├── engagements/                 #   legacy 진단 이력 (gitignored); 신규 실행은 외부 저장
│   └── patterns/                    #   known findings / FP / domain issue map
│
├── templates/                       # 보고서/인덱스/델타 템플릿
├── output-styles/                   # 출력 스타일 (Executive, Professional)
├── plugins/ch015/                   # 기존 플러그인 배포 자산 (새 CLI 설치와 중복 활성화 금지)
├── scripts/install/                 # 패키징·소유권·설정·CLI 어댑터·실행 연결·회귀 테스트
│   ├── native-execution.md          #   공통 네이티브 위임·바인딩·게이트 절차
│   ├── codex-native.md              #   Codex 연결 조건
│   ├── claude-native.md             #   Claude 연결 조건
│   ├── native-agent.cjs             #   로컬 요청 생성·스레드 연결 확인 (CLI 실행 안 함)
│   ├── native-runtime.cjs           #   공통 역할·범위·요청별 불변 연결
│   ├── native-broker.cjs            #   Lead 작업 → root 생성 → 결과/수신 확인, 중복 생성 방지
│   ├── native-broker.md             #   CISO/Lead 위임·복구 시에만 읽는 공통 중계 절차
│   ├── native-hosts.cjs             #   CLI별 식별자·위임 입력 연결
│   ├── state-tool.cjs               #   논리 산출물·저장 상태·복구·백업·관측 helper
│   ├── source-tool.cjs              #   바인딩·봉인 검사 후 소스 목록/읽기/검색
│   ├── legacy-claude.cjs            #   확인된 구형 Claude 링크 조립형 설치 이전
│   ├── shell-argv.cjs               #   공통 리터럴 명령 파서 (평가/확장 없음)
│   └── run-agent.cjs                #   모든 CLI의 구형 중첩 실행 거부
├── cursor/                          # Cursor IDE 통합
├── glossary.yaml                    # 용어집
└── install.sh                       # 설치 스크립트
```

## 테스트 구성

전체 스위트는 `npm test`로 실행합니다 (개별 실행: `npm run test:mcp|hooks|runner|lib|ast|install|prompt-injection`).

| Suite | 경로 | 내용 |
|-------|------|------|
| MCP Server | `mcp-server/test/` | Confluence/Jira/Slack 도구 + HTTP 보안 + YAML 스키마 |
| AST 분석 | `lib/ch015/ast/test/` | parser/call-graph/data-flow/taint/context-builder/multi-lang + 범위·실패 상태·증거 패킷 회귀 |
| Hooks | `hooks/test/` | 런타임 훅 + Invariant 검증 + report gate |
| Runner | `harness/exec/runner.test.js` | post-phase hook env/abort 전파 |
| Lib Unit | `lib/ch015/test/` | Finding/Scoring/Evidence/Feedback/Cache/Profiler/Candidate Ledger(reasoning v3)/Source Manifest(v2) |
| Install | `mcp-server/test/install.test.sh` | Claude/Codex 설치·제거·설정 보존·롤백·실행 연결 및 구형 등록 정리 검증 |
| Prompt Injection | `harness/test/prompt-injection/` | PI 방어 회귀 테스트 |

## 조건부 로딩 아키텍처

먼저 역할별 진입점을 읽고, 그 표가 지정한 현재 Phase의 참조 전체를 읽는다.
아래는 VA/Verifier의 실제 Phase 이름이며 모든 서비스를 하나의 1~6단계로 합치지 않는다:

- **VA Phase 0/0.5** → `common/recon.md`와 현재 `common/recon/` 참조; self-validation 후 바인딩
- **VA Phase 1** → `offsec/va/references/architecture.md`, `knowledge-base/tier1-dimensions/`, 활성 체크리스트
- **VA Phase 2~5** → VA 진입점에서 심층 분석·Self-Verify·scoring·evidence·report/ledger/handoff 참조 선택
- **Verifier R0.5** → `offsec/verifier/references/autonomous.md`; 상류 보고서 미열람 상태에서 완료 확정
- **Verifier R1/R2/R4/R5** → 자신의 완료 게이트 통과 후 각 증거·의존성·누락·보고 참조
- **Pentest/Redteam/Feedback** → 각 역할 진입점에서 필요한 참조만 선택

이것은 자동 로더나 컨텍스트 삭제 기능이 아니다. 전체 경로·77개 로딩 연결은
[지침 구조](instruction-layout.md)와 `skills/ch015/instruction-routes.json`을 참조한다.
SOC는 로드맵이며 현재 등록되는 에이전트나 스킬 디렉토리가 아니다.
이 checkout에는 `.github/workflows/tests.yml`이 없으므로 CI 자동 실행을 가정하지 않는다.

AST 결과 해석, 후보 확정, 보고서 발행 시에는 [분석 계약](analysis-contract.md)을 함께 참조합니다.
테스트 수와 평가 한계는 [구현·검증 기록](analysis-reliability-improvements-2026-09-04.md)에 구분해 기록합니다.
