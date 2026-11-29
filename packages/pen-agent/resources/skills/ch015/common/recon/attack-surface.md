> 로드 시점: Phase 0-3, Attack Surface/Auth Topology/신뢰 경계. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0-3. 공격 표면 맵 (Attack Surface Map)

Phase 1 이후 각 서비스의 차원별 리뷰에 입력으로 사용되는 공격 표면 맵을 생성합니다.

```yaml
Attack_Surface_Map:
  Entry_Points:
    collect: |
      외부 입력이 시스템에 진입하는 모든 지점을 식별하고,
      각 지점을 (PROTOCOL, OPERATION, AUTH_required)로 기록
    method: |
      1. 프레임워크의 라우팅/핸들러 등록 구조를 파악
      2. 외부 입력을 받는 모든 핸들러 식별 (프로토콜 무관)
      3. 각 핸들러에 인증 호출 존재 여부 태깅
      Note: "HTTP REST뿐 아니라 감지된 모든 통신 프로토콜의 진입점 수집"
    output_example: |
      HTTP REST:
        POST /api/users          → AUTH: yes
        GET  /api/users/[id]     → AUTH: yes
        POST /api/referral/click → AUTH: no   ← 검토 필요
      GraphQL (감지 시):
        QUERY  users             → AUTH: yes
        MUTATION createUser      → AUTH: yes
      WebSocket (감지 시):
        MSG chat.send            → AUTH: yes
        CONNECT /ws              → AUTH: no   ← 검토 필요

  Data_Stores:
    collect: "DB, 캐시, 파일 스토리지, 세션 저장소 식별"
    verify: "각 저장소의 접근 제어 메커니즘"

  Shared_State_Map:
    collect: "동일 저장소에 접근하는 코드 위치(writer/reader)와 동시 접근 후보"
    method:
      1_저장소별_접근자: |
        "이 저장소(테이블/키/큐)에 쓰기하는 코드는 어디인가? 읽기하는 코드는?"
        Data_Stores에서 식별된 각 저장소에 대해 Grep으로 접근 코드를 식별한다.
      2_동시_접근_후보: |
        "동일 저장소에 writer가 2개 이상 존재하는가?"
        존재하면 concurrency_candidate로 태그한다.
        Concurrency 모듈(C1 TOCTOU)의 직접 입력이 된다.
      3_캐시_DB_쌍: |
        "동일 데이터에 대해 캐시와 DB 양쪽에 접근하는 코드가 있는가?"
        존재하면 cache_db_pair로 태그한다.
        Concurrency 모듈(C4 Cache-DB Consistency)의 직접 입력이 된다.
    output_variables:
      - "store_id (저장소 식별자)"
      - "writers (쓰기 접근 코드 위치)"
      - "readers (읽기 접근 코드 위치)"
      - "concurrency_candidate (동시 접근 후보 여부)"
      - "cache_db_pair (캐시-DB 쌍 여부)"
    note: |
      저장소 유형(RDBMS, Redis, MQ, 파일 등)에 따라
      AI가 접근 패턴 탐지 방법을 자율 결정한다.
      위 변수는 수집할 정보 카테고리이며 고정 포맷이 아니다.

  Trust_Boundaries:
    collect: "미들웨어, API 게이트웨이, 인증 레이어 식별"
    verify: "각 경계에서 무엇이 검증되고 무엇이 통과되는지"

  Proxy_Gateway_Architecture:
    collect: "리버스 프록시, API 게이트웨이, BFF, 사이드카 패턴 식별"
    method: |
      다음 패턴으로 프록시/게이트웨이 역할을 감지한다:
      - 다른 서비스로 HTTP 요청 후 응답을 클라이언트에 중계하는 코드
      - Express/Fastify/Go 핸들러에서 upstream fetch → res.send 패턴
      - http-proxy, http-proxy-middleware, httputil.ReverseProxy 등 프록시 라이브러리
      - 응답 헤더를 루프로 복사하는 코드 (for..of headers.entries())
      - 라우트 명에 proxy, gateway, forward, relay 등이 포함된 경로
    output_variables:
      - "proxy_endpoints (프록시 역할 엔드포인트 목록)"
      - "upstream_targets (프록시 대상 서비스 출처 — 환경변수/Redis/DB/하드코딩)"
      - "response_passthrough (응답 헤더/바디 패스스루 방식 — allowlist/denylist/전체)"
    trigger: |
      감지 시 Phase 1 A3 Upstream_Response_Reflection 및
      A6 Proxy_Gateway_Response_Trust 분석을 필수 활성화한다.
      프록시 엔드포인트가 3개 이상이면 depth/data-flow.md 로딩을 권고한다.

  External_Services:
    collect: "서드파티 API 호출, 웹훅, OAuth 제공자 식별"
    verify: "외부 응답이 검증/새니타이징 되는지"

  Client_Exposure:
    collect: "클라이언트 번들에 포함되는 환경 변수, API 키, 설정 식별"
    method: |
      프레임워크별 클라이언트 노출 접두사 식별
      (NEXT_PUBLIC_, VITE_, REACT_APP_, EXPO_PUBLIC_ 등)
      빌드 시 번들에 포함되는 모든 설정도 추적

  Auth_Topology:
    collect: "인증/인가 미들웨어의 적용 구조, 실행 순서, 적용 범위"
    method:
      1_미들웨어_실행_순서: |
        "요청이 핸들러에 도달하기까지 어떤 보안 미들웨어를 어떤 순서로 거치는가?"
        AI가 프레임워크의 미들웨어 등록 구조를 파악하여 자율 추적한다.
        순서가 보안에 영향: 파싱 에러가 인증 전에 발생하면 인증 우회 가능.
      2_인증_적용_범위: |
        "모든 엔드포인트에 인증이 적용되는가? 제외된 경로가 있는가?"
        글로벌 적용 + 예외 목록, 그룹별 적용, 핸들러 내 수동 호출 —
        어떤 패턴이든 AI가 프레임워크에 맞게 자율 탐지한다.
      3_인증_분기: |
        "동일 엔드포인트에 여러 인증 방식이 존재하는가? 실패 시 fallback이 있는가?"
        JWT + API Key 병용, 인증 실패 시 anonymous fallthrough 등을 식별.
      4_토큰_흐름: |
        "토큰/세션의 발급 → 전달 → 검증 → 갱신 → 폐기 경로는?"
    output_variables:
      - "middleware_chain_order (보안 미들웨어 실행 순서)"
      - "auth_protected_routes (인증 적용 경로 그룹)"
      - "auth_unprotected_routes (인증 미적용 경로)"
      - "auth_opt_out_routes (명시적 제외 경로 — Phase 1 A1 검토 후보)"
      - "auth_fallback (인증 실패 시 동작 — anonymous 허용 여부)"
      - "token_lifecycle (발급~폐기 경로 요약)"
    note: |
      출력 구조는 프로젝트의 기술 스택에 따라 AI가 자율 조정한다.
      위 변수는 수집할 정보의 카테고리이며, 고정 스키마가 아니다.

  SDK_Surface:
    condition: "SDK 도메인이 활성인 경우에만 수집"
    collect: "SDK 공개 API 표면, 생명주기, 백엔드 통신, 로컬 저장, 배포 구조"
    method: |
      SDK 도메인이 감지되면 아래 항목을 추가로 수집한다:

      1. Public API Surface (공개 API 표면):
         - 외부에 export되는 클래스, 함수, 타입, 상수 전체 목록
         - 초기화(init/configure/setup) 진입점과 필수/선택 파라미터
         - 개발자가 설정 가능한 옵션(Options/Config 객체)과 각 기본값
         - 내부 전용으로 의도되었으나 접근 가능한 API (접근 제어 누락 후보)

      2. SDK Lifecycle (생명주기):
         - 초기화 → 설정 → 인증 → 사용 → 해제 흐름
         - 각 단계의 상태 전이 조건
         - 싱글톤 패턴 또는 다중 인스턴스 지원 여부

      3. Backend Communication (백엔드 통신):
         - SDK가 통신하는 백엔드 엔드포인트 목록과 베이스 URL 설정 방식
         - 인증 방식 (API Key 헤더, OAuth 토큰, 커스텀 서명)
         - 전송 프로토콜 (HTTPS, WebSocket, gRPC)
         - 재시도/폴백 로직과 타임아웃 설정
         - Certificate Pinning 적용 여부

      4. Local Storage (로컬 저장):
         - SDK가 로컬에 저장하는 데이터 종류 (캐시, 토큰, 설정, 로그)
         - 저장 매체 (메모리, 파일, DB, Keychain/Keystore, SharedPreferences)
         - 저장 데이터의 암호화 여부와 방식

      5. Distribution & Packaging (배포/패키징):
         - 빌드 출력물 구성 (소스맵, 심볼 파일, 디버그 정보 포함 여부)
         - 배포 채널 설정 (패키지 레지스트리, CDN, 직접 배포)
         - 아티팩트 서명/무결성 검증 설정
         - 난독화/최소화 적용 여부
```

---

