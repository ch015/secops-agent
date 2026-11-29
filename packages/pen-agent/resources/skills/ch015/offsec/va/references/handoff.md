> 로드 시점: Phase 5.1, 생성된 보고서/인덱스 확인과 핸드오프. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase 5.1: Findings Index 생성

> Phase 5의 [원장 기반 보고서 계약](../../../common/report-artifacts.md)으로 이미 생성한
> 인덱스를 사용합니다. 하류 에이전트는 봉인 해제 후 이 인덱스로 필요한 섹션을 선택 열람합니다.

```yaml
Findings_Index_Generation:
  trigger: "Phase 5 본문·인덱스 저장 후, 같은 쌍을 확인하고 handoff 연결"

  절차:
    1_생성_인덱스_확인: |
      report-check에 실제 보고서·인덱스 경로를 전달한다. 불일치면 현재 원장/분류와 섹션으로
      다시 조립·저장한다. 생성된 findings/candidate_refs/summary를 공통 메타데이터로 사용한다.
      문서 본문에서 같은 필드를 다시 추출하거나 누락 값을 0·검증 완료로 채우지 않는다.
    2_라인_오프셋_참조: |
      report-compose가 계산한 report_line_start/end와 section hash를 그대로 참조한다.
      줄번호를 모델이 다시 세지 않는다. feedback delta도 새 인덱스의 줄번호를 사용한다.
    3_Pending_Verification_참조: |
      원장의 보류 상태·확인 조건에서 생성된 pending_verification을 참조한다.
      여러 확인 조건이나 별도 REDTEAM 기록은 후보의 pending_verification 그룹 배열에 보존한다.
      조립은 기존 기록의 표현이며 새로운 검증 시나리오나 실행 권한을 만들지 않는다.
    4_Raw_Ledger_연결: |
      Phase 4.7의 raw-findings-ledger 경로를 인덱스와 handoff에 포함한다.
      final report에 없는 후보도 candidate_refs로 남기고 상태를 기록한다.
    5_Pentest_Plan_연결: |
      Phase 4.7에서 생성한 pentest plan 초안(01_va_pentest_plan-<round>.yaml) 경로를
      인덱스와 handoff에 연결한다. (plan 생성은 Phase 4.7에서 이미 완료 —
      이 시점에 신규 생성하지 않는다.) PENDING_PENTEST 후보 ↔ scenario 1:1 라우팅과
      routing.pentest_plan_id 역기록이 유지되는지 확인한다.
    6_경로_확인: |
      Phase 5에서 저장한 인덱스 경로를 그대로 반환한다. 인덱스를 다시 작성하지 않는다.
      예: 01_va_result-1st.md → 01_va_findings_index-1st.yaml
      grouped 모드: 01_va_result-1st-auth.md → 01_va_findings_index-1st-auth.yaml

  스키마: "templates/findings-index.template.yaml, templates/va-handoff.template.yaml 참조"

  크기: "필드·후보 수에 따라 달라진다. 실제 출력 크기와 계측을 사용하고 고정 절감률을 가정하지 않는다."

  소비자:
    Verifier: "R1 증거 감사 시 인덱스에서 Finding 목록 파악 → 필요 시 선택 Read"
    Pentester: "pentest_plan과 pending_verification.PENTEST에서 대상 추출 → 전문 Read 불필요"
    OffSec_Lead: "Convergence 시 raw ledger + 인덱스에서 최종 상태 분류"

  agent_return_추가: |
    Agent 반환 메시지의 storage_paths에 인덱스 파일 경로를 추가한다.
    예: storage_paths: [
      01_va_result-1st.md,
      01_va_raw_findings_ledger-1st.yaml,
      01_va_findings_index-1st.yaml,
      01_va_pentest_plan-1st.yaml,
      01_va_handoff-1st.yaml
    ]
```

---
