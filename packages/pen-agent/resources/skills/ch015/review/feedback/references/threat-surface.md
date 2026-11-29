> 로드 시점: Phase 1, opinion/review 또는 consultation 컴플라이언스 예외. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 1: Threat Surface Map (위협 표면 매핑)

```yaml
목적: "문서 섹션별로 보안 위협 표면을 식별하고 8대 아키텍처 차원에 매핑한다"

Step_1_1_오버레이_로드:
  절차:
    - "Phase 0에서 감지된 도메인의 tier2-overlay 파일을 Read"
    - "오버레이의 Core Architecture Questions를 위협 식별 시드로 활용"
    - "1-3개 오버레이만 로드 (토큰 예산 제약)"
  Loading_Rule: "감지된 도메인의 오버레이만 Read. 미감지 도메인 파일 로드 금지"
  Unload: "registry.yaml (Phase 0에서 사용 완료)"

Step_1_2_섹션별_위협_매핑:
  방법: |
    문서의 각 섹션(기능)을 8대 아키텍처 차원에 대해 질문한다:
      A1-인증: 이 기능에서 인증 메커니즘이 필요한가? 우회 경로는?
      A2-인가: 리소스 접근 제어가 필요한 지점은?
      A3-데이터흐름: 민감 데이터가 어디서 어디로 이동하는가?
      A4-입출력: 외부 입력 검증이 필요한 지점은?
      A5-시크릿: 키/토큰/자격증명 관리가 필요한 지점은?
      A6-의존성: 외부 서비스/라이브러리 신뢰 경계는?
      A7-에러처리: 민감 정보 노출 가능한 에러 경로는?
      A8-리소스: Rate limiting, DoS 방어가 필요한 지점은?
  참조: "knowledge-base/tier1-dimensions/a1-a8 파일은 Read하지 않는다. 차원명과 질문만 활용"

Step_1_3_위협_표면_레지스트리:
  출력_형식:
    per_section:
      section_ref: "문서 섹션 번호/제목"
      features: ["매핑된 기능"]
      threats:
        - dimension: "A1|A2|...|A8"
          threat: "위협 설명"
          data_at_risk: "위험 데이터"
          attack_scenario: "공격 시나리오 1줄"
    주의: |
      문서에서 언급하지 않는 기능에 대한 위협을 창작하지 않는다.
      위협이 식별되지 않은 차원은 기록하지 않는다 (모든 차원에 대해 위협을 억지로 채우지 않음).
```

---

