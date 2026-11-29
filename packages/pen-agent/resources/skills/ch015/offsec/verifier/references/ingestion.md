> 로드 시점: R0.5 산출물/게이트 확인 후 R0. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase R0: Report Ingestion (보고서 수집 — R0.5 완료 후에만 실행)

**선행 조건**: 자기 round/group R0.5 완료 게이트 통과 (Invariant I1).
새 native engagement는 [Autonomous 확정 절차](autonomous.md#native-r05-finalization)의
최종 파일과 일치하는 해시 영수증이 필요하다. 단순 Glob/ls는 완료 검사로 충분하지 않다.

```yaml
Pre_Check:
  - "native.task를 호출해 task.stage=review인 현재 과업을 받는다. autonomous이면 자기 round/group의 R0.5 완료 상태를 확인한다"
  - "finalize-autonomous 응답의 autonomous.ingestion_allowed=true를 확인한다. 응답 유실/재개 시 native-agent.cjs status로 자기 round/group을 재검사한다. Claude는 본인 --identity도 전달"
  - "gate verify-invariants는 CISO/Lead 전용이다. Verifier는 실행하거나 봉인 Read를 시험해 완료를 추측하지 않는다. status의 바인딩 성공과 autonomous 완료는 별개다"
  - "미완료이면 상류 결과를 열지 않고 같은 세션에서 R0.5 초안/메타데이터 보완 후 재검사"
  - "native/policy.json이 없는 과거 engagement만 기존 비어 있지 않은 단일 파일 계약 유지"

Input:
  report_path: "VA/Pentest/Red Team 보고서 파일 경로 (이제 Read 허용)"
  source_path: "대상 프로젝트 소스코드 경로"

Actions:
  1_Parse_Report:
    - 보고서에서 모든 Finding 추출 (F-XXX)
    - 각 Finding의 메타데이터 파싱:
        finding_id, title, severity, dimension,
        root_cause, location, evidence, attack_chain

  2_Parse_Healthy_Patterns:
    - "건전한 패턴" 섹션에서 모든 ✅ 판정 추출
    - 각 판정의 증거와 근거 파싱

  3_Parse_Score:
    - Security Score, 등급, Finding 분포 추출

  4_Build_Index:
    - Finding ID → 메타데이터 맵 생성
    - Location → Finding ID 역인덱스 생성
    - 공격 체인의 전제 조건 목록 추출
```

---
