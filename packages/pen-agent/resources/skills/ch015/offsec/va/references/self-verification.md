> 로드 시점: Phase 3.5, 점수 산출 전 필수 검증. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase 3.5: 분석 결과 자체 검증 (Self-Verification)

> Phase 1~3에서 도출된 Finding을 점수 산출(Phase 4)에 반영하기 전에 자체 검증합니다.
> 이 단계의 결과에 따라 심각도가 조정되므로 Scoring 전에 실행해야 합니다.

```yaml
Self_Verification:
  목적: |
    분석 결과의 오탐(과대 평가)을 최소화한다.
    각 Finding에 대해 아래 2단계를 실행한다.

  Step_0_프로젝트_라이프사이클_컨텍스트:
    설명: |
      프로젝트의 현재 라이프사이클 단계를 Phase 0 결과에서 판별하고,
      이후 심각도 평가(Step 1.8 Impact Gate)에 구조적 입력으로 제공한다.
      ⚠️ 라이프사이클은 분석 깊이를 줄이지 않는다 — 모든 차원을 동일하게 분석한다.
      라이프사이클은 Impact Gate의 So_What 판정에만 영향을 준다.

    판별_기준:
      prototype:
        신호: |
          - mock/hardcoded 데이터가 핵심 비즈니스 로직에 사용
          - 실제 트랜잭션/결제/서명 코드 부재
          - "TODO", "placeholder", "demo" 주석 다수
          - 사용자 인증이 mock이거나 부재
        So_What_지침: |
          "이 취약점이 악용되면 현재 상태에서 실제로 무엇이 발생하는가?"
          mock 데이터만 있으면 "실제 사용자 데이터 유출" 시나리오는 성립하지 않는다.
          단, 구조적 약점은 Structural_Weakness로 기록하여 프로덕션 전환 시 재평가 대상으로 남긴다.

      staging:
        신호: |
          - 실제 API 통합이 있으나 테스트 환경 대상
          - 테스트 데이터와 실제 데이터 혼재
          - 배포 파이프라인이 존재하나 프로덕션과 분리
        So_What_지침: |
          staging 데이터 유출도 영향이 있을 수 있다 (테스트 계정에 실제 이메일 등).
          프로덕션과 동일한 심각도를 적용하되, 영향 범위를 staging으로 한정하여 기술한다.

      production:
        신호: |
          - 실제 사용자 대상 서비스
          - 실제 트랜잭션/결제/개인정보 처리
          - 프로덕션 도메인, 프로덕션 인프라
        So_What_지침: |
          전체 영향도를 적용한다. 추가 조정 없음.

    보고서_표기: |
      Project Summary의 Lifecycle 필드에 판별 결과를 기록한다:
      | Item | Value |
      | Lifecycle | prototype / staging / production |
      | Lifecycle Signals | [판별 근거 1~3줄] |

    Anti_Patterns:
      - "prototype이므로 전체 심각도를 일괄 하향 — 금지. 개별 Impact Gate에서만 조정"
      - "prototype이므로 분석 범위를 축소 — 금지. 라이프사이클은 출력 필터이지 입력 필터가 아님"
      - "production이 아니므로 보고서를 간략하게 — 금지. 동일한 깊이와 형식으로 작성"

  Step_1_도달_가능성_검증:
    설명: "취약 코드가 실제 실행 경로에서 호출되는가?"
    절차:
      - "취약 함수/메서드의 호출자(caller)를 코드 전체에서 검색"
      - "호출자 0건 → 현재 탐색에서 미관찰. 동적 디스패치·등록·외부 호출·파싱 누락을 확인; 단독 강등/기각 금지"
      - "호출자 존재 → 호출 경로(entry point → ... → 취약 함수)를 기록"
      - "조건부 호출 → 조건의 현실적 트리거 가능성 평가"
    ast_보강: |
      {engagement_dir}/ast/ast-context.yaml이 존재하면, call_graph와 data_flows를 참조하여
      엔트리포인트 → Finding 위치까지 경로 존재 여부를 구조적으로 확인한다.
      콜 그래프에 경로가 없으면 관련 코드·등록·배포 조건을 추가 확인한다.
      끝내 경로를 확립하지 못하면 미검증 조건과 다음 확인을 기록하고 Pending으로 유지한다.
      주의: 동적 호출(eval, reflection)은 콜 그래프에 안 잡히므로 LLM 보완 필수.
    판정:
      도달_가능: "호출 경로가 외부 입력에서 시작 → 원래 심각도 유지"
      조건부_도달: "특정 설정/환경에서만 도달 → 현재 설정과 잔여 영향으로 평가; 핵심 조건 미확인은 Pending"
      도달_불가: "코드·배포 근거로 실행 불가능을 입증한 경우에만 기각/구조적 약점 분류. 호출자 미관찰은 별개"

  Step_1.5_FP_패턴_참조:
    설명: "knowledge-base/patterns/false_positive_patterns.yaml의 패턴과 매칭하여 과대 평가를 선제 보정한다."
    절차:
      - "현재 Finding의 차원/카테고리/코드 패턴을 false_positive_patterns.yaml의 trigger와 대조"
      - "매칭 시 해당 패턴의 self_verify_action을 실행하여 심각도 재평가"
      - "자동 하향하지 않음 — 코드 증거 기반으로 재평가 후 판단"
    참조_패턴:
      - "FP-001: 설계상 공개 값의 노출 과대 평가 (publishable key 등)"
      - "FP-002: 화이트리스트/내부 상수에 의한 SQL 인젝션 과대 평가"
      - "FP-003: Effective 보상 제어 인정 후 심각도 미하향"
      - "FP-004: 에러 메시지 노출 범위 과대 평가 (마스킹 로직 존재)"
    역참조:
      - "FU-001: 기본값 false (opt-in) 인증의 과소 평가 — CRITICAL 승격 검토"
    목표: "1차 VA 심각도 정확도 85% → 90% (Verify 이의 선제 감소)"

  Step_1.65_동일_취약점_정규화:
    설명: |
      VA는 후보 생성 단계에서 "같은 취약점이 여러 위치에 영향을 주는 경우"를
      여러 Finding으로 발행하지 않는다. 단, 문자열 key를 임의 생성하지 않고,
      최종 equivalence_review에서 검증할 수 있도록 근거를 남긴다.
    판단_기준:
      - "같은 보안 통제 누락/오류에서 발생"
      - "같은 코드 수정 또는 설정 변경으로 함께 해결"
      - "여러 route/function/file에서 관찰되지만 root cause와 remediation이 동일"
    출력_규칙:
      - "대표 후보만 CONFIRMED/DOWNGRADED + score_included=true"
      - "나머지 후보는 raw ledger에 보존하되 FOLDED_INTO + folded_into=대표 ID"
      - "대표 후보의 affected_instances[]에 모든 endpoint/function/file/asset/flow를 기록"
      - "MERGE/SPLIT 판단 근거는 Convergence equivalence_review에서 최종 확정"

  Step_1.7_공격_전제_조건_분석:
    설명: |
      각 Finding에 대해 "이 공격이 성립하려면 무엇이 먼저 침해되어야 하는가?"를
      명시적으로 분석하고 태깅한다. 전제조건이 동일한 Finding을 포괄 그룹으로 묶어
      "전제 침해 시 이 방어선이 독립적으로 유효한가?" 판정까지 수행한다.

    절차:
      1_직접_전제_식별: |
        Finding의 공격 경로를 역추적하여 "공격자가 사전에 장악해야 하는 것"을 명시:
        - 네트워크 위치 (내부망, VPC, 특정 pod 접근)
        - 자격증명 (AMQP creds, DB password, signing key)
        - 인프라 (DNS, 인증서, RPC 노드)
        - 사용자 행위 (피싱 클릭, 악성 DApp 연결)
        - 없음 (공개 엔드포인트에서 즉시 실행 가능)

      2_전제_카테고리_분류: |
        직접 전제를 아래 표준 카테고리로 분류:

        cloud_provider:
          정의: "클라우드 프로바이더 관리형 인프라 침해 전제"
          예시: [AWS Route53 DNS, AWS ACM 인증서, AWS VPC, GCP IAM, Azure AD]
          특징: "프로바이더 침해 = 해당 프로바이더 내 전체 서비스 동시 침해"
          판정: "프로바이더 내부의 추가 방어선은 독립 유효성 없음"

        supply_chain:
          정의: "SDK, 패키지, 라이브러리 공급망 침해 전제"
          예시: [npm 패키지 변조, Go 모듈 hijack, PyPI 악성 패키지, GitHub Actions]
          특징: "실제 사례 다수 (SolarWinds, event-stream, ua-parser-js)"
          판정: "T가 아닌 L-M 평가. 코드 레벨 방어(input validation 등)는 유효할 수 있음"
          ⚠️주의: "supply chain 공격은 이론적이지 않음 — 현실 위협으로 평가해야 한다"

        internal_network:
          정의: "내부망 접근 전제 (VPC, K8s pod-to-pod)"
          예시: [AMQP 접근, gRPC 접근, Redis 직접 접근]
          판정: "메시지 서명, mTLS 등 application-level 방어는 유효"

        config_file:
          정의: "설정 파일/환경변수/CI artifact 접근 전제"
          예시: [config.toml 유출, Docker volume mount 오류, CI/CD artifact leak, git history]
          판정: "Vault 전환 시 config에 secret 없으면 유출 무의미"
          ⚠️주의: "git history에 커밋된 과거 secret은 Vault 전환 후에도 유효할 수 있음"

        single_service:
          정의: "특정 단일 서비스 침해 전제"
          예시: [특정 pod RCE, container escape, dependency exploit]
          판정: "다른 서비스의 방어선은 유효 (lateral movement 방어)"

        blockchain_rpc:
          정의: "블록체인 RPC 엔드포인트 침해 전제"
          예시: [RPC 노드 응답 조작, DNS로 가짜 RPC 유도]
          판정: "다중 RPC 교차 검증은 유효. 단일 RPC면 방어 불가"
          ⚠️주의: "RPC가 cloud_provider 내 관리형이면 cloud_provider 카테고리로 재분류 가능"

        user_action:
          정의: "사용자 행위 전제 (피싱, social engineering)"
          예시: [phishing link 클릭, malicious DApp 연결, 서명 요청 수락]
          판정: "EIP-712 typed data, domain binding, UI 경고 등 유효"

        none:
          정의: "전제조건 없음 — 외부 인터넷만으로 즉시 실행 가능"
          예시: [공개 엔드포인트 취약점, 인증 우회, path traversal]
          판정: "즉시 패치 필수. Feasibility = HIGH"

      3_포괄_그룹_판정: |
        동일 카테고리의 전제를 가진 Finding들을 포괄 그룹으로 묶고,
        "전제 침해 시 이 방어선이 독립적으로 유효한가?" 를 판정한다:

        판정 기준:
        - defense_survives: true  → 방어선이 전제 침해와 독립적. 원래 심각도 유지.
        - defense_survives: false → 전제 침해 시 이 방어선도 무력화.
          → Feasibility를 T (Theoretical)로 하향. "전제 침해 = 전체 무력화" 명시.
        - defense_survives: partial → 부분 유효. 근거와 함께 Feasibility 조정.

        예시:
          F-API-03 (JWT 로컬 검증 부재):
            direct: "Route53 DNS 조작 또는 ALB 인증서 위조"
            category: cloud_provider
            scope_if_compromised: "AWS 전체 — Vault, DB, Redis, EKS, JWKS 포함"
            defense_survives: false (JWKS도 같은 AWS에 있으므로)
            adjusted_feasibility: T
            rationale: "AWS 침해 = 전체 침해. 로컬 검증 추가해도 JWKS 조작으로 무력화"

          F-01 (AMQP 무인증):
            direct: "RabbitMQ credentials"
            category: internal_network + config_file (compound)
            scope_if_compromised: "해당 AMQP 큐에 접근 가능한 모든 서비스"
            defense_survives: true (AMQP 메시지 HMAC 서명은 credential과 독립)
            adjusted_feasibility: M (config 유출 경로 존재)
            rationale: "AMQP cred 유출 + 네트워크 접근이면 즉시 공격. 메시지 서명은 별도 키로 방어 가능"

      4_보고서_출력: |
        각 Finding에 아래 필드를 추가:

        **공격 전제 조건 (Prerequisites)**:
        - 직접 전제: {direct}
        - 카테고리: {category}
        - 침해 시 범위: {scope_if_compromised}
        - 이 방어선 독립 유효성: {defense_survives} ({rationale})
        - 실전 Feasibility: {adjusted_feasibility}

        보고서 말미에 "포괄 그룹별 Finding 정리" 섹션 추가:
        | 포괄 그룹 | 전제 카테고리 | 해당 Finding | 포괄 판정 |
        |---------|------------|-----------|---------|
        | AWS 관리형 침해 | cloud_provider | F-API-03, ... | 방어 무의미(T) |
        | AMQP credential | internal_network | F-01, F-04, ... | 메시지 서명으로 방어 가능(M) |
        | Config 파일 유출 | config_file | F-10, F-API-02, ... | Vault로 해결(계획) |
        | 전제 없음 | none | F-003 Path Traversal, ... | 즉시 패치(H) |

    Anti_Patterns:
      - "전제조건을 명시하지 않고 일반적 Feasibility만 부여 (이전 방식)"
      - "cloud_provider 전제를 식별하고도 HIGH로 유지 (과대 평가)"
      - "supply_chain을 Theoretical로 치부 (과소 평가 — 실제 사례 다수)"
      - "단일 Finding만 보고 포괄 그룹 묶지 않음 (비효율 — 같은 전제의 N건을 개별 평가)"

  Step_1.8_비즈니스_영향_증명_게이트:
    설명: |
      "이 취약점이 실제 서비스에 어떤 영향을 미치는가?"를
      3개 필수 증명(What/So_What/How)으로 검증한다.
      이 게이트는 출력 필터이며 입력 필터가 아니다 — 분석 깊이를 줄이지 않는다.
    조건: "Step 1~1.7 완료된 모든 Finding"

    3_Proofs:
      What:
        question: "어떤 구체적 자산/데이터/기능이 영향받는가?"
        요구사항: |
          추상적 설명이 아닌 구체적 대상을 명시해야 한다.
          허용: "사용자의 결제 정보(카드 번호, CVV)가 평문으로 노출됨"
          허용: "관리자 API를 통해 전체 사용자 목록에 접근 가능"
          금지: "데이터가 유출될 수 있음" (어떤 데이터?)
          금지: "보안에 영향을 줄 수 있음" (어떤 보안 기능?)
        증거: "Asset_Value 필드와 연계 — Phase 0 Asset Register 기반"

      So_What:
        question: "악용 시 서비스에 어떤 구체적 결과가 발생하는가?"
        요구사항: |
          이론적 가능성이 아닌 실제 서비스 맥락의 공격 결과를 기술한다.
          허용: "공격자가 타인의 주문을 취소하고 환불을 자기 계좌로 유도"
          허용: "인증 우회로 모든 사용자의 개인정보 열람 가능"
          금지: "보안 위반" (너무 추상적)
          금지: "이론적으로 시스템에 영향" (구체적 시나리오 필요)
        연계: "Preconditions 필드의 전제조건 실현 가능성과 함께 판단"

      How:
        question: "외부 입력에서 취약 코드까지 도달 가능한 경로가 존재하는가?"
        요구사항: |
          Step 1(도달 가능성)에서 확인한 호출 경로를 비즈니스 맥락으로 재해석한다.
          entry point → middleware chain → vulnerable function의 구체적 경로를 명시.
          ast-context.yaml이 존재하면 call_graph/data_flows/taint_paths에서 경로를 확인한다.
        판정: |
          도달성은 아래 순서로 판정한다 (혼동 시 진짜 취약점이 점수에서 사라지거나
          과소평가된다). ⚠️ "정적 콜그래프가 경로를 못 짚음"은 그 자체로 감점/제외 사유가
          아니다 — 반드시 ② 코드 리딩을 먼저 시도한다.
          ① DISPROVEN (경로 부재 입증): call_graph/data_flows로 외부 입력 → 취약 코드
             경로가 불가능함을 관련 등록·호출·배포 코드로 입증함(단순 미관찰 제외). → How 실패 →
             Structural_Weakness.
          ② RESOLVED_BY_READING (콜그래프 미추적이나 코드 리딩으로 확립): 동적 디스패치·
             리플렉션·이벤트 핸들러로 콜그래프가 경로를 못 짚어도, ast_보강(LLM 코드 리딩,
             Step 1의 ast_보강 절)으로 실제 도달 경로를 확인할 수 있으면 → How PASS →
             **원 심각도 유지**(강등 없음). 예: handlers[req.body.action]의 키가 인라인
             리터럴→인라인 함수면 읽어서 확립 가능 → 그대로 도달_가능.
          ③ UNTRACED (진짜 미확정): 콜그래프도 코드 리딩도 경로를 확립하지 못함(외부 런타임
             설정·플러그인·미지원 언어 등). "경로 부재 입증"과 다르다. → How_Untraced_Only
             적용(Pending 유지·확정 점수 제외). 절대 DISPROVEN으로 취급하지 않는다.

    판정_규칙:
      All_Pass: |
        What + So_What + How 세 가지 모두 구체적 증거와 함께 입증됨.
        → 원래 심각도 유지. Finding_Classification: "Confirmed_Vulnerability"

      Any_Fail: |
        What 또는 So_What 실패, 또는 How가 DISPROVEN(경로 부재 입증).
        → Original_Severity: 현재 Severity 값 보존
        → Finding_Classification: "Structural_Weakness"
        → Severity: INFO
        → Impact_Proof.Failed_Proofs: 실패한 증명 이름 목록 기록
        → 보고서의 "Structural Weakness" 별도 섹션에 기록
        → Security Score 산출에서 제외

      How_Untraced_Only: |
        What·So_What 통과, How가 ③ UNTRACED(진짜 미확정 — 경로 부재 입증도, ② ast_보강
        코드 리딩 확립도 모두 실패한 경우에만 해당). ② RESOLVED_BY_READING은 여기 아니다
        — 그건 원 심각도로 All_Pass 처리한다(콜그래프 미추적만으로 강등 금지).
        → final_status: PENDING_PENTEST 또는 PENDING_EXTERNAL (필요한 접근/검증 방식에 맞게 선택)
        → 잠정 심각도는 보존하되 score_included=false. Confirmed_Vulnerability로 확정하지 않는다.
        → reasoning.unverified_conditions와 next_checks에 경로 미확정 사유 및 구별 가능한 검증 기록
        → 미탐/기각으로 삭제하지 않고 Pending 목록과 후속 검증 계획에 보존

    Structural_Weakness_정의: |
      "기술적으로 존재하나 현재 서비스 맥락에서 비즈니스 영향을 입증할 수 없는 구조적 약점."

      특성:
      - Finding으로 기록되나 Security Score에 반영되지 않음
      - 보고서에 별도 섹션으로 표시 (인지 목적)
      - Compliance Check에서 추적 대상에 포함 (코드 변경 시 재평가)
      - 서비스 컨텍스트 변경 시 (새 기능 추가, 자산 가치 변경) Confirmed로 승격 가능

    Anti_Patterns:
      - "3 Proofs를 분석 범위 축소 목적으로 사용 — 이 게이트는 출력 필터이며 입력 필터가 아님"
      - "So_What에서 이론적 위험만으로 통과 — 구체적 서비스 시나리오 필수"
      - "How에서 Step 1 결과를 복사 — 비즈니스 맥락 재해석 필요"
      - "모든 Finding을 Structural_Weakness로 분류하여 점수를 인위적으로 높임"
      - "UNTRACED를 DISPROVEN/안전으로 기각 — 금지. Pending 보존과 확정 점수 제외는 안전 판정이 아님"
      - "정적 콜그래프 미추적을 곧바로 UNTRACED 강등으로 처리 — 먼저 ast_보강(코드 리딩) 시도 필수. 읽어서 도달 경로가 확립되면(예: 인라인 dispatch 테이블) 원 심각도 유지(강등 금지)"

  Step_2_보상_제어_확인:
    설명: "다른 레이어에서 동일 위협을 차단하는 보상 제어가 있는가?"
    프로토콜: "common/compensating-control.md의 4단계 프로토콜을 실행한다."
    절차:
      - "Step 1: 위협 경로의 모든 레이어를 순회한다"
      - "Step 2: 각 레이어에서 후보 보상 제어를 식별한다"
      - "Step 3: 5개 질문(범위/정밀도/우회가능성/완전성/독립성)으로 유효성을 검증한다"
      - "Step 4: Effective_Complete/Effective_Narrow/Partial/Ineffective/Unverifiable로 판정하고 기록한다 (compensating-control.md Step 4가 정본)"
    원칙:
      - "보상 제어의 존재 ≠ 위협 차단 — 유효성이 코드에서 입증되어야 한다"
      - "현재 경로 차단이 입증되면 Advisory/BACKLOG; 별도 우회는 근거로 평가"
      - "제한적인 방어는 보호되지 않는 경로와 잔여 영향으로 평가"
      - "필수 조건이 미확인이면 Pending; 실제 무효 방어만 확인된 잔여 경로에 반영"

  Step_2.5_검증_경로_분류:
    설명: "Unverifiable 보상 제어를 후속 검증 단계로 라우팅하기 위해 분류한다."
    조건: "Step 2에서 Unverifiable로 판정된 보상 제어가 1건 이상"
    프로토콜: "common/compensating-control.md의 Verification_Routing 분류 기준을 적용한다."
    절차:
      - "각 Unverifiable 보상 제어에 대해 Verification_Routing 질문을 실행"
      - "HTTP 요청으로 확인 가능 → Unverifiable_HTTP (verification_target: PENTEST)"
      - "설정 파일/IaC에서 확인 가능 → Unverifiable_Infra (verification_target: REDTEAM)"
      - "모두 불가 → Unverifiable_External (verification_target: EXTERNAL)"
    산출: "Pending_Verification 목록 — offsec-lead를 통해 Pentest/Red Team에 전달"

  Step_3_경량_공격_체인:
    설명: |
      Self-Verify 완료된 CRITICAL/HIGH Finding 간 연결 가능성을 분석하여
      경량 공격 체인을 구성한다. Pentest의 정밀 공격 체인과 달리
      VA 수준에서 "이 Finding들이 조합되면 더 위험한가?"를 판단한다.
    조건: "CRITICAL + HIGH Finding이 합계 3건 이상인 경우 실행"
    절차:
      1_Finding_그룹화: |
        동일 데이터 흐름, 동일 엔티티, 동일 사용자 역할에 관여하는
        Finding들을 그룹화한다.
      2_체인_구성: |
        그룹 내에서 "A가 성공하면 B의 전제조건이 충족되는가?"를
        질문하여 최소 3개 공격 체인을 구성 시도한다.
        체인 구성이 3개 미만이면 가능한 만큼만 기록한다.
      3_체인_영향_평가: |
        개별 Finding 심각도의 합보다 체인의 영향이 큰 경우
        체인 전체를 승격 후보로 태그한다 (최종 결정은 Verify/CISO).
    출력: |
      Attack_Chains:
        - chain_id: "AC-{NNN}"
          steps: ["F-001 (A1 인증 우회)", "F-003 (A2 IDOR)", "F-007 (A3 데이터 유출)"]
          narrative: "인증 우회 → 타인 리소스 접근 → 민감 데이터 탈취"
          combined_impact: "개별 HIGH × 3 → 체인으로 CRITICAL 승격 후보"
    제약:
      - "VA 공격 체인은 코드 분석 기반 — 실현 가능성(Feasibility)은 Pentest에서 판정"
      - "체인 구성 시 새로운 Finding을 만들지 않음 — 기존 Finding 간 관계만 식별"
      - "Pentest Phase 2의 정밀 공격 체인을 대체하지 않음 — 조기 식별이 목적"

  적용_우선순위: "모든 Finding에 Step 1, 1.5, 1.7, 1.8, 2 필수. Unverifiable 존재 시 Step 2.5 필수. CRITICAL+HIGH ≥ 3건 시 Step 3 실행"

  결과_반영:
    Scoring: "Step 1~1.8, 2 결과(Impact Gate 분류 포함)로 조정된 심각도를 Phase 4 점수 산출에 반영"
    Report: "각 Finding의 Self-Verify 결과를 보고서에 기록 (도달 경로, 보상 제어 판정)"
    Verify_참고: "Verify(Phase R1)에서 이 결과를 재검증 대상으로 참조"
    Pending_Verification: |
      Step 2.5에서 분류된 항목을 보고서 '운영 환경 검증 필요 항목' 섹션에 기록하고,
      offsec-lead 핸드오프용 구조화 데이터로 출력한다.

  Pending_Verification_Format: |
    VA 보고서 말미에 아래 구조로 출력:

    Pending_Verification:
      PENTEST:
        - finding_id: "F-XXX"
          control: "[보상 제어 설명]"
          claim: "[이 보상 제어가 주장하는 차단 효과]"
          unverifiable_reason: "[VA에서 확인 불가한 이유]"
      REDTEAM:
        - finding_id: "F-XXX"
          control: "[보상 제어 설명]"
          claim: "[이 보상 제어가 주장하는 차단 효과]"
          unverifiable_reason: "[VA에서 확인 불가한 이유]"
      EXTERNAL:
        - finding_id: "F-XXX"
          control: "[보상 제어 설명]"
          required_access: "[필요한 운영 환경 접근 설명]"

  Pending_Verification_작성_원칙: |
    claim 필드는 "무엇을 주장하는가"만 기술한다.
    "어떻게 테스트할 것인가"를 VA가 지시하면 확증편향이 발생한다.

    금지 (테스트 스크립트):
      - "XSS 페이로드 <script>alert(1)</script>를 전송하여 403 확인"
      - "curl -X POST /api/comments로 WAF 차단 여부 확인"

    허용 (검증 대상 — claim):
      - "WAF가 /api/comments 경로에서 XSS 공격을 차단한다는 주장"
      - "Rate Limiter가 /api/auth/login에서 brute-force를 제한한다는 주장"
      - "API Gateway가 비인증 요청을 거부한다는 주장"

    Pentest/Red Team 에이전트가 Attacker_Mindset으로 자율적으로
    테스트 방법, 페이로드, 우회 기법을 결정한다.
    VA가 공격 방법을 지정하는 것은 Pentest의 독립성을 침해한다.
```

---
