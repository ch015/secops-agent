# 대규모 프로젝트 스캐너 (Project Scanner — Tier 0)

> 기본 결정론 workload 스캔 이후 대규모로 판정된 프로젝트를 분해하여
> 보안 표면 맵을 생성합니다. 전체 코드를 읽지 않고
> 구조/설정/라우트 등록/import 패턴만 분석합니다.
> 기본 스캔은 `agent-plan init`에서 모든 새 실행에 적용되며 별도 모델을 호출하지 않습니다.
> 이 문서는 대규모 분해가 필요한 경우의 모델 Scanner 프로토콜입니다.

---

## 설계 원칙

```yaml
Principles:
  Speed_Over_Depth: |
    Tier 0는 정밀 분석이 아니다. 목적은:
    - 프로젝트를 독립 분석 단위(Unit)로 분해
    - 모든 대상 파일의 담당을 배정하고 보안 관련 파일의 우선순위를 식별
    - 전체 API 표면과 인증 구조 개요 파악
    전체 코드를 읽지 않는다. 구조와 진입점만 파악한다.

  Grep_Not_Read: |
    파일 내용은 Grep으로 패턴 매칭만 수행한다.
    파일을 처음부터 끝까지 Read하지 않는다.
    예외: 설정 파일(config, env, Dockerfile)은 전체 Read 허용.

  Compact_Output: |
    출력은 구조화된 YAML로 압축한다.
    후속 Tier에서 사용할 메타데이터만 포함한다.
    산문형 분석 보고서를 작성하지 않는다.
```

---

## 실행 모델

```yaml
Model: "native=inherit; legacy cost-optimized harness may select haiku"
이유: |
  Tier 0는 패턴 매칭과 구조 파싱만 수행한다.
  native 실행에서 임의로 모델을 변경하지 않는다. 요청/실제 모델과 실제 반환 사용량을 구분한다.
  오래된 가격표로 비용 절감률을 확정하지 않는다.
```

---

## Phase 구조

```
Phase S0: 서브프로젝트 탐지 → Unit Manifest
Phase S1: Unit별 기술 스택 식별
Phase S2: Unit별 보안 표면 파일 식별
Phase S3: 전체 API 인벤토리 + 인증 구조 개요
Phase S4: 대형 Unit 분할 판단
Phase S5: 출력 (security_surface_map.yaml)
```

---

## Phase S0: 서브프로젝트 탐지

```yaml
Phase_S0:
  방법: |
    프로젝트 루트의 디렉토리 구조를 분석하여
    실행·신뢰 경계 → 기능·데이터 책임 → 호출 관계 → 분석 부담 순으로 분리한다.
    빌드/배포 단위는 단서이며 디렉토리 하나를 자동으로 유닛 하나로 보지 않는다.
    모든 source_manifest.source_files를 한 유닛 또는 근거 있는 제외에 배정한다.
    inventory_exclusions도 검토하여 설정·스키마·설치 코드가 정책상 빠지지 않았는지 확인한다.

  탐지_기준:
    - "자체 의존성 파일 보유 (package.json, go.mod, requirements.txt, Cargo.toml)"
    - "자체 Dockerfile 보유"
    - "자체 main/entry point 보유"
    - "독립 디렉토리에 위치"

  출력:
    unit_manifest:
      - unit_id: "U{N}"
        name: "서브프로젝트명"
        paths: ["상대 경로"]
        rationale: "분리 이유"
        responsibility: "담당 기능과 데이터"
        type: "backend | frontend | indexer | worker | contract | sdk"
        lang: "Go | TypeScript | Python | Rust | Solidity"
        counts: "런타임 scan-check가 manifest로 file_count/loc 계산; 수기로 추정하지 않음"
```

---

## Phase S1: 기술 스택 식별

```yaml
Phase_S1:
  방법: |
    각 Unit의 의존성 파일과 설정 파일만 Read하여 기술 스택을 식별한다.
    소스코드는 읽지 않는다.

  읽는_파일:
    - "package.json (dependencies 섹션만)"
    - "go.mod (require 블록만)"
    - "Dockerfile"
    - "docker-compose.yml (해당 시)"
    - "*.env.example, *.env.* (변수 이름만 — 값은 무시)"
    - "설정 파일 (config.*, .env.example)"

  추출_정보:
    - framework: "Express, Gin, Next.js, Echo, ..."
    - auth_library: "NextAuth, jwt-go, passport, ..."
    - database: "PostgreSQL, Redis, MongoDB, ..."
    - blockchain: "ethers, web3, go-ethereum, ..."
    - deployment: "Serverless, Container, Traditional"
```

---

## Phase S2: 보안 표면 파일 식별

```yaml
Phase_S2:
  방법: |
    Grep 도구로 보안 관련 패턴을 검색하여
    보안 분석이 필요한 파일만 식별한다.
    파일 내용을 읽지 않고 파일 경로만 수집한다.
    
    # ─── P2-8: AST 기반 탐지로 전환 (단계적) ─────────────────
    # 장기 목표: 정규식에서 tree-sitter 쿼리(언어별 AST)로 이행.
    # 단계:
    #   1) 현재(regex)를 1차 후보 필터로 유지 (빠른 globbing)
    #   2) AST 단계를 추가하여 false positive 축소:
    #      - Go/TS/JS/Python/Java에 대해 tree-sitter parser를 사용해
    #        router 등록, handler 정의, DB access call site를 의미 수준에서 식별
    #      - 커스텀 래퍼 함수(예: app.route2(), db.exec2())도 동명 규칙이 아닌
    #        호출 체인으로 탐지
    #   3) 고위험 유틸 탐지: verifyJWT / decrypt / exec / eval / deserialize /
    #      fetch / query 같은 함수의 호출 밀도가 임계 이상인 파일을 자동 승격
    #   4) 파일명 기반 휴리스틱('utils', 'common')으로 제외 금지 — 고위험 유틸이
    #      이런 경로에 숨는 경우가 많음
    # 구현체 위치: lib/scanner/ast/*.js (tree-sitter-grammars bundle 예정)
    # 현재는 규약(convention)만 문서화 — 하네스 데이터셋(P2-5)에서 recall이
    # 목표치에 도달하지 않을 때 AST 단계를 실제 활성화한다.

  보안_표면_카테고리:

    entry_points:
      설명: "외부 요청을 받는 라우트/핸들러"
      탐색: |
        Grep으로 파일 경로만 수집 (output_mode: files_with_matches):
        - Go: "func.*Handler|router\.(GET|POST|PUT|DELETE|PATCH)|\.HandleFunc"
        - TS/JS: "app\.(get|post|put|delete|patch)|router\.|export.*route|NextResponse"
        - Python: "@app\.(get|post|route)|urlpatterns"

    auth_files:
      설명: "인증/인가 관련 파일"
      탐색: |
        파일명 패턴: "*auth*, *guard*, *middleware*, *session*, *permission*, *role*"
        코드 패턴: "jwt|token|session|cookie|bearer|oauth|2fa|totp"

    crypto_files:
      설명: "암호화/서명/키 관련 파일"
      탐색: |
        코드 패턴: "sign|verify|encrypt|decrypt|hash|hmac|keccak|ecdsa|private.?key|secret.?key"

    data_access:
      설명: "DB/스토리지 접근 파일"
      탐색: |
        코드 패턴: "SELECT|INSERT|UPDATE|DELETE|\.Query|\.Exec|\.Find|prisma\.|supabase\."
        파일명 패턴: "*repository*, *dao*, *model*, *migration*, *schema*"

    transaction_files:
      설명: "자금/거래 관련 파일 (prediction 특화)"
      탐색: |
        코드 패턴: "withdraw|deposit|transfer|settle|balance|order|trade|bid|payout|refund"

    config_files:
      설명: "보안 설정 파일"
      탐색: |
        파일명: "Dockerfile, docker-compose*, .env*, cors*, nginx*, *.config.*"
        코드 패턴: "CORS|helmet|rate.?limit|csrf|csp|origin"

    contract_files:
      설명: "스마트 컨트랙트 (해당 시)"
      탐색: |
        파일 확장자: "*.sol"
        패턴: "contract |function |modifier |require\\(|msg\\.sender"

  출력:
    security_surface:
      - unit_id: "U1"
        categories:
          entry_points: ["path1.go", "path2.go"]
          auth_files: ["path3.go"]
          crypto_files: ["path4.go"]
          data_access: ["path5.go", "path6.go"]
          transaction_files: ["path7.go"]
          config_files: ["Dockerfile", ".env.example"]
        total_security_files: N
        total_security_lines: N (wc -l로 산출)
```

---

## Phase S2.5: 비즈니스 로직 사각지대 탐색 (Anti-Confirmation-Bias Pass)

> Phase S2의 키워드 매칭은 "보안 = 보안 키워드 포함"이라는 확증편향을 내포한다.
> 이 Phase는 키워드에 매칭되지 않는 파일 중 보안 위험이 있는 파일을 식별한다.

```yaml
Phase_S2_5:
  목적: |
    S2에서 보안 표면으로 분류되지 않은 파일 중
    비즈니스 로직 취약점, 동시성 결함, 정밀도 문제 등
    "보안 키워드 없이 위험한" 파일을 식별한다.
    
    확증편향 차단 원칙:
    "키워드에 매칭되지 않음 ≠ 보안과 무관함"

  탐색_카테고리:

    business_logic:
      설명: "비즈니스 규칙 결함 후보 — 가격/수량/상태 조작 가능성"
      탐색: |
        S2에서 미분류된 파일 중 아래 경로 패턴에 위치한 파일:
        - usecase/, domain/, service/, logic/, core/
        이 파일들은 보안 키워드가 없어도 비즈니스 규칙(가격 결정,
        주문 상태 전이, 환급 조건, 수수료 계산)을 구현하므로
        로직 결함이 CRITICAL 취약점이 될 수 있다.
      분류: "business_logic"

    concurrency:
      설명: "동시성/레이스 컨디션 후보"
      탐색: |
        goroutine/channel/async를 사용하지만
        동기화 메커니즘(mutex, lock, atomic, transaction)이 없는 파일:
        - Go: "go func|goroutine|<-chan" 있으나 "sync\\.Mutex|sync\\.Lock" 없는 파일
        - TS/JS: "Promise\\.all|async.*await" 있으나 트랜잭션 처리 없는 파일
      분류: "concurrency"

    numeric_precision:
      설명: "수치 정밀도 결함 후보 — 금융 연산"
      탐색: |
        부동소수점 또는 큰 수 연산을 사용하는 파일:
        - Go: "float64|float32|big\\.Int|big\\.Float|math\\."
        - TS/JS: "Number|parseFloat|toFixed|BigInt"
        금융/거래 프로젝트에서 정밀도 결함은 자금 손실로 직결.
      분류: "numeric_precision"

    external_io:
      설명: "외부 입출력 — SSRF/응답 신뢰/타임아웃 결함 후보"
      탐색: |
        외부 API 호출을 하지만 S2의 보안 키워드에 매칭되지 않는 파일:
        - HTTP 클라이언트 사용 + 보안 키워드 없음
        - 파일/네트워크 I/O + 입력 검증 키워드 없음
      분류: "external_io"

    sql_construction:
      설명: "SQL 직접 조합 — 인젝션 후보"
      탐색: |
        문자열 연결/포맷으로 SQL을 조합하는 파일:
        - "fmt.Sprintf.*SELECT|INSERT|UPDATE|DELETE"
        - 문자열 + 연산자로 쿼리 구성
        S2의 data_access와 중복될 수 있으나,
        S2에서 누락된 파일을 보완한다.
      분류: "sql_construction"

    generated_code:
      설명: "자동 생성 코드 중 보안 설정 포함 파일"
      탐색: |
        gen/, generated/, proto/ 디렉토리의 파일 중
        gRPC 인터셉터, 검증 로직, 직렬화 설정이 포함된 파일만 식별:
        - "Interceptor|Validator|Marshal|Unmarshal|RegisterService"
        전체 gen/ 코드를 분석하지 않고, 보안 설정 파일만 선별.
      분류: "generated_security_config"

  출력: |
    S2 출력에 아래 카테고리를 추가:
    security_surface:
      - unit_id: "U1"
        categories:
          ... (S2 기존 카테고리) ...
          business_logic: ["path1.go", "path2.go"]
          concurrency: ["path3.go"]
          numeric_precision: ["path4.go"]
          external_io: ["path5.go"]
          sql_construction: ["path6.go"]
          generated_security_config: ["gen/platform/v1/interceptor.go"]

  VA_전달_방식: |
    S2.5에서 식별된 파일은 VA Agent에 별도 카테고리로 전달한다.
    VA Agent는 이 파일들을 "보안 키워드 없이 위험한 파일"로 인지하고
    Phase 2(Deep Analysis)에서 비즈니스 로직/동시성/정밀도 관점으로 분석한다.
    S2 파일(정밀 분석)과 S2.5 파일(경량 분석)의 분석 깊이는 다를 수 있다.
```

---

## Phase S3: API 인벤토리 + 인증 구조 개요

```yaml
Phase_S3:
  방법: |
    entry_points 파일에서 Grep으로 라우트 등록 패턴을 추출하여
    전체 API 엔드포인트 인벤토리를 생성한다.
    인증 미들웨어 적용 여부도 함께 파악한다.

  출력:
    api_inventory:
      - unit_id: "U1"
        endpoints:
          - method: "POST"
            path: "/api/v1/orders"
            auth: "middleware detected" | "no auth detected"
            file: "handlers/order.go:45"
        auth_pattern:
          type: "JWT middleware | session | API key | none detected"
          middleware_file: "middleware/auth.go"
          applied_to: "global | per-route | mixed"

    cross_unit_communication:
      - from: "U1"
        to: "U2"
        protocol: "HTTP | gRPC | message queue | shared DB"
        evidence: "파일명:라인 (Grep 결과)"

    shared_data_map:
      설명: |
        동일 데이터 소스(DB 테이블, Redis 키, 메시지 큐 토픽)에
        접근하는 서비스 쌍을 식별한다.
        이것은 Cross_Reference에서 "암묵적 신뢰" 탐색의 핵심 입력이다.
      탐색: |
        1. 각 Unit의 DB 접근 파일에서 테이블명/컬렉션명을 Grep으로 추출
        2. 동일 테이블에 쓰는 Unit과 읽는 Unit을 매핑
        3. gRPC proto 정의에서 서비스 호출 관계를 추출
        4. 메시지 큐 토픽/이벤트 이름에서 발행/구독 관계를 추출
      출력:
        - resource: "orders 테이블"
          writers: ["U1 (platform-service)", "U3 (chain-indexer)"]
          readers: ["U2 (admin-api)", "U4 (service-api)"]
          validation_gap_risk: |
            writer가 외부 데이터를 검증 없이 쓰고
            reader가 DB 데이터를 무조건 신뢰하면
            검증 갭이 발생한다.
```

---

## Phase S4: 대형 Unit 분할 판단

```yaml
Phase_S4:
  방법: |
    신규 실행은 source_manifest.workload를 사용한다. scan-check가 각 Unit의 원시 LOC와
    workload 유효 LOC를 함께 계산하며, 여러 파일로 된 Unit의 유효 LOC > 40K이면
    AUDIT_UNIT_TOO_LARGE로 분할을 요구한다. 내부 실행·신뢰·모듈 경계에 따라 분리한다.
    잠금파일 전체 줄 수만으로 불필요한 유닛을 만들지 않는다. 실제 파일 배정과 커버리지는 전량 유지한다.
    workloadVersion 없는 기존 실행은 저장된 정책의 원시 LOC 기준과 게이트 계약을 유지한다.

  임계값:
    warning: "유효 LOC 20K 이상 → 분할 권장"
    required: "여러 파일 Unit의 유효 LOC 40K 초과 → 분할 필수; 단일 대형 파일은 집중 후속 검토"

  분할_기준:
    - "Go: 패키지 경계 (internal/, pkg/, cmd/)"
    - "TS: 디렉토리 경계 (src/modules/, src/features/)"
    - "도메인 경계 (auth, order, settlement, user)"

  출력:
    split_recommendations:
      - unit_id: "U3"
        reason: "보안 파일 45K줄 — 분할 필수"
        suggested_sub_units:
          - sub_id: "U3a"
            name: "platform-service/auth"
            path: "internal/auth/"
            security_lines: 12000
          - sub_id: "U3b"
            name: "platform-service/trading"
            path: "internal/trading/"
            security_lines: 18000
```

---

## Phase S5: 최종 출력

정식 스키마와 실행 예시는 [Scanner contract](../../../docs/scanner-contract.md)를 따른다.
네 산출물은 모두 `schema_version: 2` 객체여야 한다.

- `00_scan_manifest.yaml`: `units[{id, paths[], rationale, responsibility}]`, `exclusions[{paths[], reason, evidence}]`.
- `00_security_surface_map.yaml`: `units[{unit_id, files[]}]`. 우선순위이며 분석 범위를 축소하지 않는다.
- `00_api_inventory.yaml`: `units[{unit_id, entries[]}]`. HTTP 외 IPC/RPC/CLI도 포함한다.
- `00_scan_plan.yaml`: `cross_unit_flows[{id, unit_ids[], owner, description}]`, `independent_units[{unit_id, reason}]`.

같은 유닛을 네 파일에서 동일 ID로 참조한다. `paths`에 쉼표로 여러 경로를 합치지 않는다.
인증·상태 전이·패키지 설치 등 유닛 간 흐름의 검증 담당을 반드시 지정한다.
본문은 `state write`의 stdin, 로컬 파일은 `state write-file PATH INPUT_FILE`로 저장한다.
저장 결과와 persistence를 확인하고 Lead가 `gate agent-plan scan-check`를 실행하도록 반환한다.
파일 수·LOC는 런타임 계산값을 사용한다. 다음 작업은 고정 배치의 종료를 기다리지 않고 빈 슬롯에 투입한다.

---

## Anti-Patterns

```yaml
Anti_Patterns:
  Full_Code_Read: |
    Tier 0에서 소스 파일을 처음부터 끝까지 Read하지 않는다.
    목적은 '어디를 볼 것인가'를 결정하는 것이지 '분석'이 아니다.

  Premature_Analysis: |
    보안 이슈를 발견하려 하지 않는다.
    Finding 생성은 Tier 1의 역할이다.
    Tier 0는 지도를 그리는 것이다.

  Over_Classification: |
    보안 표면 분류에서 완벽을 추구하지 않는다.
    누락보다 과포함이 낫다 — Tier 1이 불필요한 파일을 스킵하는 것은 싸지만,
    Tier 0이 보안 파일을 누락하면 Tier 1이 해당 취약점을 영원히 놓친다.
```
