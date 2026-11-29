> 로드 시점: Phase 3, opinion 모드만. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 3: Opinion/Review Generation (의견/검토 생성)

### Mode: Opinion (의견서)

```yaml
목적: "위협별 MUST / MUST NOT / SHOULD 보안 구현 의견을 생성한다"

Constraint_Levels:
  MUST:
    정의: "미준수 시 보안 목표 달성 불가"
    표기: "MUST (RFC 2119)"
    요건: "반드시 CWE/OWASP/NIST 근거 1개 이상"
    예시: "인증 토큰은 MUST 서버사이드에서 검증한다 (CWE-345, OWASP A07:2021)"
  MUST_NOT:
    정의: "실행 시 직접적 취약점 발생"
    표기: "MUST NOT (RFC 2119)"
    요건: "CWE 매핑 필수. 해당 코드 패턴이 왜 위험한지 구체 설명"
    예시: "클라이언트 제출 가격을 MUST NOT 결제 금액으로 사용한다 (CWE-472)"
  SHOULD:
    정의: "방어 심층(defense-in-depth), 베스트 프랙티스. 미준수 시 잔여 위험 증가"
    표기: "SHOULD (RFC 2119)"
    요건: "미준수 시 잔여 위험을 명시"
    예시: "API 응답에 SHOULD rate limit 헤더(X-RateLimit-*)를 포함한다 (미준수 시 클라이언트 자체 조절 불가)"

Quality_Gate:
  - "MUST에는 반드시 CWE/OWASP/NIST 근거 참조"
  - "MUST 비율 ≤ 50% (전체 의견 대비). 초과 시 SHOULD로 재분류 검토 — 과잉 설계 방지"
  - "코드 관련 MUST/MUST NOT에는 Phase 4에서 코드 예시 필수"
  - "문서 섹션 순서를 따른다. 섹션을 건너뛰지 않는다"

ID_Scheme: "OP-{NNN} (001부터 순차. 문서 섹션 순서)"

Output_Format:
  per_opinion:
    id: "OP-001"
    section_ref: "원본 문서 섹션"
    constraint: "MUST | MUST NOT | SHOULD"
    title: "의견 제목 (한글)"
    description: "의견 본문 — 무엇을, 왜, 어떤 수준으로"
    basis: "표준/규제 근거 (복수 가능)"
    cwe: "CWE-NNN (MUST/MUST NOT 필수)"
    risk_if_ignored: "미준수 시 위험 (1-2문장)"
```

