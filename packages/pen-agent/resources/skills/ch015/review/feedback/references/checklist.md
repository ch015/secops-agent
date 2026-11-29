> 로드 시점: Phase 5, opinion/review만. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 5: Checklist Assembly (체크리스트 + Risk Acceptance)

```yaml
목적: "의견/Finding을 실행 가능한 체크리스트로 조립하고 Risk Acceptance를 명시한다"

Step_5_1_체크리스트_생성:
  opinion_mode:
    구조:
      - "[ ] OP-001: [MUST] 인증 토큰 서버사이드 검증"
      - "[ ] OP-002: [MUST NOT] 클라이언트 제출 가격 사용"
      - "[ ] OP-003: [SHOULD] Rate limit 헤더 포함"
    정렬: "MUST → MUST NOT → SHOULD 순서. 각 그룹 내 문서 섹션 순"

  review_mode:
    구조:
      - "[ ] C-01: PAN 토큰화 미설계 — 출시 전 해결"
      - "[ ] H-01: JWT 서명 검증 누락 — 30일"
      - "[ ] M-01: API rate limiting 미설계 — 90일"
      - "[ ] L-01: 에러 응답 정보 노출 — 백로그"
    정렬: "CRITICAL → HIGH → MEDIUM → LOW 순서"

Step_5_2_Risk_Acceptance:
  필수: true
  설명: |
    "제로 리스크는 존재하지 않는다. SHOULD/MEDIUM/LOW 항목 중
     비즈니스 판단으로 수용 가능한 잔여 위험을 명시적으로 기록한다."
  포맷:
    per_accepted_risk:
      id: "OP-NNN 또는 M-NN/L-NN"
      risk_description: "수용하는 위험"
      justification: "수용 근거 (비용 대비 영향, 보상 제어 등)"
      compensating_control: "대체 완화 조치 (있는 경우)"
      review_date: "재검토 일자 (미지정 시 '다음 정기 리뷰')"
  주의:
    - "MUST / MUST NOT / CRITICAL / HIGH는 Risk Acceptance 대상이 아님"
    - "Risk Acceptance는 '빈 섹션'이 되어도 반드시 포함 (해당 없음 시 '해당 없음' 명시)"

Step_5_3_이터레이션_비교:
  trigger: "--previous <path> 옵션 제공 시"
  절차:
    - "이전 리뷰 문서를 Read"
    - "이전 의견/Finding과 현재를 ID/내용 기준 매칭"
    - "신규(NEW), 유지(UNCHANGED), 변경(CHANGED), 해결(RESOLVED) 분류"
    - "Delta Summary 섹션 추가"
  출력:
    delta_summary:
      new: ["OP-015: 신규 OAuth 스코프 관련"]
      resolved: ["OP-003: 이전 리뷰에서 지적된 세션 관련 — 설계 반영 확인"]
      changed: ["OP-007: rate limit 기준값 변경"]
      unchanged_count: 12
```

---

