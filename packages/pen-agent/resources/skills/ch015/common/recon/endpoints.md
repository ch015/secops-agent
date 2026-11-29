> 로드 시점: Phase 0-4, API/자동 노출 엔드포인트 인벤토리. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 0-4. API 엔드포인트 인벤토리

프레임워크별 라우트 등록 패턴을 탐색하여 전체 API 엔드포인트 목록을 생성합니다.

```yaml
프레임워크별_라우트_탐색:
  방법론: |
    "특정 프레임워크 구문에 의존하지 않는다.
     프레임워크의 라우팅/핸들러 등록 구조를 파악하고,
     AI가 감지된 스택에 맞는 패턴을 자율적으로 결정한다."

  대표적_패턴: # 참고용 예시, 이에 한정되지 않음
    Next.js:
      - "src/app/**/route.ts → App Router API Routes"
      - "pages/api/**/*.ts → Pages Router API Routes"
    Express:
      - "router.get/post/put/patch/delete() 패턴"
    Go_HTTP:
      - "라우터 라이브러리(chi, gin, mux 등)의 라우트 등록 함수"
    Python_Web:
      - "FastAPI 데코레이터, Django urlpatterns, Flask route"
```

### 자동 노출 엔드포인트 추론 (Auto_Exposed_Endpoints)

코드에 명시된 라우트 외에, **프레임워크/라이브러리/설정이 자동 노출하는 엔드포인트**를 추론합니다.
이 추론 결과는 후속 Phase의 입력이 되며, 후속 Phase는 자체 추론하지 않습니다 (재현성 보장 + 책임 분리).

```yaml
Auto_Exposed_Endpoints_Inference:
  목적: |
    프레임워크가 코드 명시 없이 자동 노출하는 엔드포인트를 추론한다.
    이 결과는 다음의 입력이 된다:
    - VA Phase 1 A2(인가): 관리자/디버그 엔드포인트 보호 검토
    - VA Phase 1 A5 Active_State_Management: 프로덕션 디버그/내부 비활성화 검토
    - api.yaml API-INV-002: 문서화되지 않은 엔드포인트 검토
    - Pentest Phase 6.0 Sweep_3: 라이브 검증 (--url 시)

  방법론:
    No_Pattern_List: |
      "고정 카탈로그를 외부 파일에서 로드하지 않는다.
       Phase 0-1에서 감지된 프레임워크/의존성/설정에서 AI가 자율 추론한다.
       프레임워크 버전 변경 시 카탈로그 갱신 필요 없음."

    Evidence_Required: |
      "각 후보에 의존성/설정/코드 증거(file:line 또는 dependency 참조) 필수.
       증거 없는 추론은 출력하지 않는다 (오탐 방지)."

    Reachability_Check: |
      "비활성화 설정 발견 시 후보에서 제외.
       (예: management.endpoints.web.exposure.exclude=* 설정 → /actuator/* 미출력)"

  탐색_차원:
    1_의존성_분석: |
      Phase 0-1의 의존성 파일을 분석하여 자동 노출 라이브러리 식별:
      - 의존성 자체가 엔드포인트를 자동 등록하는가?
      - AI는 프레임워크 동작 원리에서 추론 (패턴 목록 아님)
      
      대표 예시 (참고, 이에 한정되지 않음):
      - spring-boot-starter-actuator → /actuator/* (헬스/메트릭/env/beans 등)
      - springdoc-openapi-ui → /swagger-ui/, /v3/api-docs
      - @nestjs/swagger → SwaggerModule.setup() 호출 경로
      - fastapi → /docs, /redoc, /openapi.json (기본)
      - django.contrib.admin → /admin/
      - flask-admin → /admin/
      - express-actuator → /info, /metrics, /health

    2_설정_파일_분석: |
      프레임워크 설정에서 자동 노출 활성/비활성 여부 확인:
      - Spring: application.{properties,yml}의 management.endpoints.web.exposure
      - NestJS: main.ts의 SwaggerModule.setup() 호출 경로
      - FastAPI: FastAPI(docs_url=, redoc_url=) 설정
      - Django: settings.py의 INSTALLED_APPS, DEBUG, urls.py의 admin 등록
      - Express: app.use(swaggerUi.serve, ...) 호출 경로

    3_프레임워크_명세_지식: |
      AI가 감지된 프레임워크의 기본 노출 동작을 추론한다.
      - 프레임워크 미감지 시 추론하지 않음 (오탐 방지)
      - 버전별 기본값 차이가 있으면 의존성 버전 참조

    4_명시적_비활성화_확인: |
      비활성화 코드/설정 발견 시 해당 후보 제거:
      - production 프로파일에서 swagger 비활성화
      - DEBUG=False 시 Django debug toolbar 미노출
      - actuator endpoint exclude 설정

  출력_형식:
    Auto_Exposed_Endpoints:
      - path: "/actuator/health"
        framework: "Spring Boot"
        confidence: "high | medium | low"
        evidence:
          - "spring-boot-starter-actuator (pom.xml:42)"
          - "management.endpoints.web.exposure 미명시 (application.properties)"
        config_check: "기본 노출 (명시적 비활성화 없음)"
        sensitivity: "low (헬스만) — env/beans/mappings 추가 노출 시 high"
        downstream:
          - "VA A5 Active_State_Management 입력"
          - "Pentest Sweep_3 검증 대상"

      - path: "/swagger-ui/"
        framework: "Spring Boot + springdoc-openapi"
        confidence: "high"
        evidence:
          - "springdoc-openapi-ui (pom.xml:67)"
        config_check: "production 프로파일 비활성화 미확인"
        sensitivity: "API 명세 노출 (medium)"

  미감지_시:
    출력: "Auto_Exposed_Endpoints: []"
    의미: |
      자동 노출 라이브러리 미감지 — 프레임워크가 자동 노출하지 않거나
      ch015가 추론할 수 있는 증거 부재. 후속 Phase는 자체 추론하지 않음.

  Anti_Patterns:
    - "고정 카탈로그를 외부 파일에서 로드 (가변성 부담, 철학 위반)"
    - "감지되지 않은 프레임워크에 대해 추측으로 후보 생성 (오탐)"
    - "증거(의존성/설정 file:line) 없이 후보 출력"
    - "활성화 여부 확인 없이 의존성만 보고 후보 생성"
```

---

