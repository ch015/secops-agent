# Selective Read Protocol (대용량 파일 분석 프로토콜)

> 개별 소스 파일의 전체 Read로 인한 컨텍스트 포화를 방지한다.
> 모든 실행 모드(initial/targeted/feedback/deep_audit)에 적용된다.
> Phase 0.5(Binding) 시점에 로드하여 전 Phase에 걸쳐 적용한다.

---

## 설계 원리

```yaml
Principles:
  Context_Is_Finite: |
    단일 Agent 세션의 컨텍스트 윈도우는 유한하다.
    대형 파일 전체를 한 번에 읽으면 후속 분석에 쓸 컨텍스트가 줄어들며,
    자동 컨텍스트 압축(compaction) 시 Phase 중간 추론 결과가 유실된다.

  Grep_Before_Read: |
    파일을 읽기 전에, 현재 분석 관심사에 맞는 패턴으로 위치를 특정한다.
    "아마 여기 있을 것"이라는 추측으로 전체 Read하지 않는다.

  AST_As_Supplement: |
    ast-context.yaml이 존재하면 함수 line range를 활용하되,
    AST가 놓칠 수 있는 동적 디스패치/콜백/DI 패턴은 Grep이 보완한다.
    AST만으로 Read 범위를 결정하지 않는다.
    analysis_health/source_inventory/parse_failures를 먼저 확인한다.
    evidence_packets는 제한된 발췌다. 패킷 밖 코드가 검증되었다고 가정하지 않는다.

  Middleware_Exception: |
    보안 미들웨어/Guard/Filter 파일은 방어선 자체이므로
    크기와 무관하게 전체 Read가 허용된다 (대부분 50-300줄).
```

---

## 임계값

```yaml
Thresholds:
  selective_read_trigger: 500  # 줄 기준. 이 이상이면 Selective Read 강제
  full_read_max: 500           # 이하이면 전체 Read 허용
  context_window_per_file: 200 # 단일 Read 호출당 권장 최대 줄 수
  grep_context_lines: 30       # Grep 매칭 라인 ±N줄 Read
  evidence_context_lines: 10   # Evidence Verify 시 ±N줄 Read
```

---

## 판단 절차

```yaml
Selective_Read_Protocol:

  Step_0_Size_Check:
    설명: "Read 전에 파일 크기를 확인한다"
    방법:
      - "Phase 0-7(File Size Annotation)의 large_files 목록 참조"
      - "목록에 없으면: wc -l 또는 Bash(`wc -l <path>`)로 확인"
      - "entry_points.endLine은 핸들러 경계이지 파일 길이가 아님; 파일 크기 추정에 사용 금지"
    결과:
      - "500줄 이하 → 전체 Read 허용. 절차 종료."
      - "500줄 초과 → Step 1로 진행."

  Step_1_Grep_First:
    설명: "현재 분석 차원/관심사에 맞는 패턴으로 위치를 특정한다"
    패턴_예시:
      A1_Authentication:
        - "authenticate, login, verify, token, session, jwt, passport"
        - "sign(In|Up|Out), createSession, validateToken, refreshToken"
      A2_Authorization:
        - "authorize, permission, role, access, policy, canAccess, isAllowed"
        - "guard, middleware, interceptor, @UseGuards, @PreAuthorize, before_action"
      A3_DataFlow:
        - "sanitize, validate, escape, encode, trust, boundary"
        - "pipe, transform, serialize, deserialize"
      A4_InputOutput:
        - "input, param, body, query, parse, req\\., request\\."
        - "render, response, res\\., send, json, html, template"
      A5_Secrets:
        - "secret, key, password, env, config, credential, apiKey"
        - "process\\.env, os\\.environ, getenv"
      A6_Dependencies:
        - "fetch, axios, http, request, got, superagent"
        - "exec, spawn, eval, Function, import\\("
      A7_ErrorHandling:
        - "catch, error, exception, throw, panic, rescue"
        - "logger, log\\., console\\., sentry, bugsnag"
      A8_Resources:
        - "limit, rate, throttle, timeout, queue, pool, buffer"
        - "memory, cpu, connection, max, capacity"
    실행: |
      Grep(<path>, pattern=<차원별 패턴>, context_lines=0)
      → 매칭 라인 번호 목록 획득
      → 인접 라인 그룹화 (30줄 이내 연속 매칭은 하나의 블록으로)
      → 각 블록을 ±30줄 확장하여 Read 범위 결정
    결과:
      - "Grep 매칭 있음 → Step 3(Read 실행)으로"
      - "Grep 매칭 없음 → Step 2로"

  Step_2_AST_Guided:
    설명: "Grep 결과 없을 때 AST 정보로 Read 범위를 결정한다"
    조건: "ast-context.yaml 존재 시에만 적용"
    방법:
      - "entry_points에서 해당 파일의 함수/핸들러 line range 확인"
      - "call_graph에서 보안 관련 callee를 가진 함수 식별"
      - "taint_paths에서 해당 파일이 source/sink인 경로의 line range 확인"
    결과:
      - "관련 함수 발견 → 해당 함수의 line range만 Read"
      - "관련 함수 없음 → Step 2B(Fallback)로"

  Step_2B_Fallback:
    설명: "Grep과 AST 모두 결과가 없을 때의 구조 파악 전략"
    방법:
      - "파일 첫 100줄 Read (import/export/class 선언 확인)"
      - "구조 파악: export된 함수/클래스 목록, 주요 import 확인"
      - "보안 관련 함수가 식별되면 해당 범위만 추가 Read"
      - "첫 100줄과 무매치만으로 보안 무관 판정 금지; 호출자·export·데이터 사용처를 추가 조사"
      - "판단 불가이면 미검토 범위/이유/다음 확인 기록; Healthy 또는 커버리지 완료로 집계 금지"
    제한: "대형 파일은 분할 Read. 주장 확인에 필요하면 함수/핸들러/관련 파일 전체를 여러 호출로 읽는다"

  Step_3_Execute_Read:
    설명: "특정된 범위만 Read(offset, limit)로 읽는다"
    규칙:
      - "단일 Read 호출당 200줄 이내 권장"
      - "200줄 초과 필요 시 복수 Read로 분할 (중요 섹션 우선)"
      - "읽은 내용에서 추가 추적이 필요하면 다시 Step 1부터 반복"
    금지: "offset/limit 없는 전체 Read 호출"
```

---

## 필수 전체 Read 예외 (Mandatory Full-Read Exceptions)

```yaml
Full_Read_Exceptions:
  설명: |
    아래 파일 유형은 크기와 무관하게 전체 Read가 허용된다.
    이들은 방어선 자체이거나 구조 이해에 필수적인 파일이다.

  허용_대상:
    Security_Middleware:
      - "인증 미들웨어 (auth.js, auth.ts, auth.py, auth_middleware.*)"
      - "인가 Guard (guard.*, policy.*, permission.*)"
      - "입력 검증 미들웨어 (validator.*, sanitizer.*)"
      - "Rate limit 설정 (rate-limit.*, throttle.*)"
      - "CORS 설정 (cors.*)"
      - "보안 헤더 설정 (helmet.*, security-headers.*)"
    이유: "보안 미들웨어는 대부분 50-300줄. 방어선의 로직 전체를 이해해야 우회 경로를 식별 가능"

    Configuration:
      - "라우트 정의 파일 (routes.*, router.*) — 300줄 이하인 경우"
      - "환경 변수 파일 (.env.example, config.*) — 200줄 이하인 경우"
      - "Gateway/프록시 설정 (nginx.conf, kong.yaml, traefik.*)"
    이유: "설정 파일은 선언적이므로 부분 Read 시 전체 맥락 유실"

    Small_Critical:
      - "인증 스키마/모델 (user.model.*, auth.schema.*) — 300줄 이하"
      - "암호화 유틸 (crypto.*, encryption.*, hash.*) — 300줄 이하"
    이유: "보안 핵심 로직이 짧은 파일에 집중된 경우"

  크기_상한: |
    예외 대상이 1000줄을 초과하면 읽기를 분할한다.
    해당 경로의 방어 로직 전체와 등록/적용 순서를 확인할 의무는 유지한다.
```

---

## Evidence Verification 최적화 (Phase 4.5 / Verifier R1)

```yaml
Evidence_Read_Protocol:
  목적: |
    Finding의 file:line 증거 재확인 시, 최소 범위만 읽어
    컨텍스트 예산을 보존한다.

  규칙:
    Single_Finding: |
      인용 확인은 정확한 line ±10줄에서 시작한다. 의미론적 판단에 부족하면 확장한다.
      Read(path, offset=line-10, limit=20)

    Multiple_Findings_Same_File: |
      동일 파일을 참조하는 복수 Finding이 있으면:
      1. 모든 참조 line 번호를 수집
      2. 인접 line (50줄 이내)은 하나의 블록으로 병합
      3. 병합된 블록 각각을 ±10줄 확장하여 1회 Read
      4. 블록 간 간격이 50줄 초과면 별도 Read 호출로 분리

    Cross_Reference_Trace: |
      attack chain의 중간 hop 확인 시:
      - 각 hop의 값 정의·변환·재할당·방어·호출 지점을 연결해 확인
      - ±20줄 발췌로 분기/적용 순서를 확인할 수 없으면 enclosing 함수와 미들웨어까지 분할 Read
      - 미해결 경로는 reasoning.unverified_conditions/next_checks로 남긴다
```

---

## Anti-Patterns (금지 패턴)

```yaml
Anti_Patterns:
  - id: SR-AP-1
    name: "전체 Read"
    pattern: "500줄 초과 파일을 offset/limit 없이 전체 Read"
    위험: "컨텍스트 과소비 → 후속 분석 품질 저하 또는 compaction 유발"

  - id: SR-AP-2
    name: "반복 전체 Read"
    pattern: "같은 대형 파일을 서로 다른 차원/Phase에서 반복 전체 Read"
    위험: "누적 컨텍스트 소비 폭발 → 이전 Phase 결과 compaction 유실"

  - id: SR-AP-3
    name: "추측 기반 Read"
    pattern: "Grep/AST 확인 없이 '아마 여기 있을 것' 추측으로 전체 Read"
    위험: "무관한 코드가 컨텍스트 점유 → attention 낭비"

  - id: SR-AP-4
    name: "과도한 context_lines"
    pattern: "분기/방어 확인 등 이유 없이 Grep 매칭 1건에 광범위 Read"
    위험: "실질적으로 전체 Read와 동일한 효과"

  - id: SR-AP-5
    name: "Evidence Verify 과다 Read"
    pattern: "단순 인용 존재 확인에 불필요하게 파일 전체를 Read (의미론적 검증의 확장 읽기는 허용)"
    위험: "15개 Finding × 전체 Read = 컨텍스트 즉시 포화"
```

---

## 적용 시점 및 로딩 규칙

```yaml
Loading:
  load_at: "Phase 0.5 (Binding)"
  unload_at: "해제하지 않음 — 전 Phase에 걸쳐 유효"
  적용_대상:
    - "VA Auditor (initial/targeted/feedback/deep_audit 모드)"
    - "Pentester (코드 분석 Phase)"
    - "Verifier (R0.5 Autonomous / R1 Evidence Retrace)"
  참조_관계:
    - "skills/ch015/common/recon/middleware-inventory.md Phase 0-7 → large_files 목록을 Step 0에서 참조"
    - "context-loading.md → Load_On_Demand 원칙과 상호 보완"
    - "skills/ch015/common/offsec-lead/preanalysis.md → Attack Surface Priority와 결합 (P0 파일은 미들웨어 전체 Read 허용)"
```
