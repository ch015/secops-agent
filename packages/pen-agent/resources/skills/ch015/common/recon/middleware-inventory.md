> 로드 시점: Phase 0-7, 파일 크기/미들웨어/도메인 P0 우선순위. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0-7. 파일 크기 측정 + 미들웨어 인벤토리 (File Size & Middleware Inventory)

Phase 0-5(환경 변수)와 Phase 0-6(디렉토리 구조) 완료 후,
보안 표면 파일의 크기와 미들웨어 목록을 수집하여 **Selective Read Protocol**의 기초 데이터를 생성한다.

```yaml
Phase_0_7_File_Size_Middleware:

  목적: |
    1. 500줄 초과 보안 표면 파일을 사전 식별 → Selective Read 판단 기초 제공
    2. 보안 미들웨어 파일을 인벤토리화 → 필수 분석 대상 마킹
    3. 외부 표면 우선순위(Attack Surface Priority) 분류의 입력 데이터 생성

  # ─────────────────────────────────────────────────────────
  # Part A: 파일 크기 측정
  # ─────────────────────────────────────────────────────────
  File_Size_Annotation:
    방법: |
      Phase 0-3(공격 표면 맵) + Phase 0-4(API 인벤토리)에서 식별된
      보안 표면 파일에 대해 라인 수를 측정한다:

      [Bash] wc -l <security_surface_files> | sort -rn | head -30

      보안 표면 파일 = 엔트리포인트 핸들러 + 라우트 정의 + 서비스 레이어 + 모델
      (test/, docs/, assets/ 등은 제외)

    판정_기준:
      - "500줄 이하: strategy=full_read (Selective Read 불필요)"
      - "501-1500줄: strategy=selective_read"
      - "1501줄 이상: strategy=selective_read + priority=high (컨텍스트 위험 높음)"

    출력:
      large_files:
        - path: "src/controllers/main.controller.ts"
          lines: 3200
          strategy: "selective_read"
          priority: "high"
        - path: "src/services/payment.service.ts"
          lines: 1800
          strategy: "selective_read"
          priority: "normal"
        - path: "src/middleware/auth.ts"
          lines: 180
          strategy: "full_read"
          category: "middleware"
      summary:
        total_loc: 85000          # 보안 표면 파일 총 라인 수
        large_file_count: 7       # 1000줄 이상 파일 수
        selective_read_count: 12  # 500줄 이상 파일 수
      fanout_hint: |
        이 수치는 읽기 우선순위용이며 에이전트 수를 직접 결정하지 않는다.
        agent-plan init의 기본 workload 스캔이 생성한 fanout_decision을 사용한다.
        source_manifest.workload.summary의 유효 수치가 분량 판정 기준이다.

  # ─────────────────────────────────────────────────────────
  # Part B: 미들웨어 인벤토리
  # ─────────────────────────────────────────────────────────
  Middleware_Inventory:
    방법: |
      프레임워크/언어 무관하게 미들웨어 역할 파일을 식별한다.
      Grep 패턴 + 디렉토리 구조 + 파일명 휴리스틱의 조합:

      [Grep] 파일명 패턴:
        middleware/, guard/, filter/, interceptor/, policy/,
        *middleware*, *guard*, *filter*, *interceptor*, *policy*,
        *auth*, *permission*, *access-control*, *rate-limit*,
        *cors*, *helmet*, *validator*, *sanitizer*

      [Grep] 코드 패턴 (프레임워크별):
        JS/TS:  "app.use(", "router.use(", "@UseGuards(", "@UseInterceptors("
        Python: "@app.before_request", "middleware_class", "MIDDLEWARE ="
        Go:     ".Use(", "r.Use(", "middleware.New"
        Java:   "@PreAuthorize", "implements Filter", "implements HandlerInterceptor"
        Ruby:   "before_action", "before_filter", "Rack::Middleware"
        PHP:    "$this->middleware(", "->middleware(", "Route::middleware("
        C#:     "[Authorize", "UseMiddleware<", "app.Use("
        Elixir: "plug :", "pipeline :"
        Rust:   ".wrap(", "middleware::", "Guard"
        Kotlin: "@PreAuthorize", "intercept("

    분류:
      Layer_0_Gateway:
        대상: "nginx.conf, kong.yaml, traefik.*, ingress.yaml, api-gateway.*"
        속성: "인프라 레벨 방어선 — 코드보다 상위에서 트래픽 제어"
      Layer_1_Global:
        대상: "app.use()로 등록된 전역 미들웨어"
        속성: "모든 요청에 적용 — 순서가 보안에 결정적"
      Layer_2_Route:
        대상: "특정 라우트/컨트롤러에 적용된 미들웨어"
        속성: "적용 범위 제한적 — opt-out 패턴 확인 필요"
      Layer_3_Decorator:
        대상: "데코레이터/어노테이션 기반 (NestJS Guard, Spring Security)"
        속성: "클래스/메서드 단위 적용 — 누락 시 무방비"

    출력:
      middleware_inventory:
        - path: "src/middleware/auth.ts"
          layer: "Layer_1_Global"
          type: "authentication"
          lines: 85
          mandatory_read: true
        - path: "src/guards/role.guard.ts"
          layer: "Layer_3_Decorator"
          type: "authorization"
          lines: 45
          mandatory_read: true
        - path: "nginx/nginx.conf"
          layer: "Layer_0_Gateway"
          type: "gateway"
          lines: 120
          mandatory_read: true

  # ─────────────────────────────────────────────────────────
  # Part C: Attack Surface Priority 분류
  # ─────────────────────────────────────────────────────────
  Attack_Surface_Priority:
    설명: |
      외부 공격자 시점에서 도달 가능성 기준으로 엔트리포인트를 우선순위 분류한다.
      Phase 0-4(API 인벤토리) 결과 + Part B(미들웨어 인벤토리)를 결합하여 판단.

    # ─── 범용 P0 정의 (모든 도메인 공통) ───
    Universal_P0_Definition: |
      P0 = 공격자 제어 입력이 방어 계층 없이 위험 처리(dangerous sink)에 도달하는 경로.
      이 정의는 HTTP 엔드포인트에 국한되지 않으며, 모든 도메인의 "외부 진입점"에 적용된다.
      도메인별 구체적 P0 식별 기준은 해당 도메인의 tier2-overlay에서 Domain_P0_Definition으로 정의한다.

    # ─── 도메인별 P0 Dispatch ───
    Domain_P0_Dispatch: |
      Phase 0-2에서 감지된 활성 도메인에 따라 P0 식별 기준을 결정한다:

      1. 활성 도메인의 tier2-overlay에 Domain_P0_Definition이 존재하면 → 그것을 적용
      2. Domain_P0_Definition이 없으면 → 아래 Backend/API 기본값을 적용
      3. 복합 도메인 프로젝트(Davinci 등)에서는 서브프로젝트별로 도메인이 다를 수 있음
         → 각 서브프로젝트의 도메인에 맞는 P0 정의를 각각 적용
      4. overlay 미로드 시 보수적 기본값: "모든 외부 진입점 = P0"

      현재 Domain_P0_Definition이 정의된 overlay:
        - knowledge-base/tier2-overlays/ai-agent.md (AI_ML 도메인)
        - knowledge-base/tier2-overlays/native-client.md (NativeClient 도메인)
        - (향후 확장: mobile, sdk, web3-wallet 등)

    # ─── Backend/API 기본값 (HTTP 도메인) ───
    분류_기준:
      P0_Unauthenticated_External:
        정의: "외부에서 인증 없이 직접 도달 가능한 엔드포인트"
        식별_방법:
          - "라우트 정의에 인증 미들웨어/Guard 미적용"
          - "글로벌 auth 미들웨어의 exclude/skip 목록에 포함"
          - "Public API로 명시된 엔드포인트"
          - "OAuth callback, webhook receiver, health check, signup/login"
        보수적_기본값: "미들웨어 적용 여부 불확실 → P0으로 분류 (과대평가 허용)"

      P1_Authenticated_External:
        정의: "외부에서 인증 후 도달 가능한 엔드포인트"
        식별_방법:
          - "인증 미들웨어/Guard가 적용된 일반 API"
          - "JWT/Session 필수 경로"
        주의: "인증 통과 후의 인가(BOLA, IDOR) 결함 가능"

      P2_Internal_Service:
        정의: "내부 서비스 간 호출 (외부 직접 접근 불가)"
        식별_방법:
          - "내부 전용 포트/호스트 바인딩"
          - "서비스 메시 내부 통신 (gRPC, internal HTTP)"
          - "메시지 큐 consumer (Kafka, RabbitMQ, SQS)"
        주의: "내부 간 인증 미적용 시 lateral movement 경로"

      P3_Internal_Authenticated:
        정의: "내부 전용 + 별도 인증이 있는 경로"
        식별_방법:
          - "Admin 패널 (내부 네트워크 + admin auth)"
          - "내부 도구 (mTLS, VPN 뒤)"
        분석_수준: "구조 확인만 (deep analysis 불필요)"

    불확실_처리: |
      ⚠️ 미들웨어 적용 여부를 코드에서 판별할 수 없는 경우:
      - API Gateway 뒤에서 인증이 처리되는 경우
      - 환경 변수로 인증 활성화/비활성화되는 경우
      - DI 컨테이너에서 Guard가 런타임 주입되는 경우
      → 모두 P0으로 분류 (보수적 기본값, uncertain=P0)

    출력:
      attack_surface_priority:
        P0:
          count: 8
          endpoints:
            - "POST /auth/signup"
            - "POST /webhook/stripe"
            - "GET /health"
            - "POST /api/v1/public/search"
        P1:
          count: 45
          endpoints: "(생략 — 전체 API 인벤토리에서 인증 적용 확인된 것)"
        P2:
          count: 12
          endpoints: "(내부 gRPC/메시지 큐 consumer)"
        P3:
          count: 3
          endpoints: "(admin 패널)"

  # ─────────────────────────────────────────────────────────
  # Agent Hint (하류 Agent에 전달되는 지시)
  # ─────────────────────────────────────────────────────────
  Agent_Hint:
    selective_read: |
      ⚡ large_files에 strategy=selective_read로 마킹된 파일은
      skills/ch015/common/selective-read.md 프로토콜에 따라
      Grep→부분 Read로 분석하세요. 전체 Read 금지.

    middleware_first: |
      ⚡ middleware_inventory의 mandatory_read=true 파일은
      핸들러 분석 전에 먼저 전체 Read하세요.
      미들웨어의 인증/인가 로직을 이해한 상태에서 핸들러를 분석해야
      우회 경로를 식별할 수 있습니다.

    priority_order: |
      ⚡ 분석 순서: P0 → P1 → P2 → P3
      P0 엔드포인트를 먼저 deep analysis하고,
      예산 부족 시 P2/P3는 structural 확인만으로 충분합니다.

  Anti_Patterns:
    - "미들웨어 파일을 식별하지 않고 핸들러만 분석 → 방어선 우회 경로 놓침"
    - "모든 엔드포인트를 동등하게 분석 → P0 대상에 예산 부족"
    - "파일 크기 확인 없이 대형 파일 전체 Read → 컨텍스트 포화"
    - "P0 분류 시 'uncertain'을 P1로 내림 → 실제 무인증 엔드포인트 놓침"
```

---
