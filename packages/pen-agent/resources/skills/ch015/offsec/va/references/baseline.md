> 로드 시점: Phase 5B, full audit 완료 시. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase 5B: Baseline Snapshot 생성

> Full VA 완료 후 자동으로 기준선 스냅샷을 생성합니다.
> Compliance Check(이행점검)에서 이전 진단의 범위와 결과를 참조하는 데 사용됩니다.

```yaml
Baseline_Snapshot_Generation:
  trigger: "Phase 5 보고서 생성 완료 후 자동 실행"
  skip_when: "compliance_check(patch-verify, delta-scan) 모드에서는 생성하지 않음"

  절차:
    1_데이터_수집: |
      Phase 0(Recon) 결과에서:
      - commit_hash: git rev-parse HEAD
      - 분석 대상 파일 목록, 소스 라인 수
      - 활성 도메인, 분석 모드 (llm/ast)
      Phase 1~3 결과에서:
      - 분석된 차원 목록 (A1~A8)
      - 적용된 표준 (OWASP, CWE 버전)
      - 로드된 Tier 2 오버레이
      Phase 4 결과에서:
      - 심각도별 Finding 수 (Structural_Weakness 포함)
      - Security Score, Grade, Pass 여부

    2_파일_리스트_및_해시: |
      분석 대상 소스 파일의 정렬된 상대 경로 목록을:
      (a) 00_baseline_file_list.txt로 저장한다 (개별 파일 소속 확인용).
      (b) SHA-256 해시하여 baseline.scope.files_examined.list_hash에 기록한다 (동일 집합 빠른 검증용).
      Compliance delta-scan의 Previously_Undetected 판정은 (a)의 파일 목록을 사용한다.
      해시만으로는 개별 파일 소속 여부를 판정할 수 없으므로 파일 목록이 필수이다.

    3_저장: |
      engagement 디렉토리에 아래 2개 파일을 저장한다:
      - 00_baseline_snapshot.yaml (templates/baseline-snapshot.template.yaml 스키마)
      - 00_baseline_file_list.txt (분석 대상 파일의 정렬된 상대 경로, 줄당 1개)

  출력:
    - "{engagement_dir}/00_baseline_snapshot.yaml"
    - "{engagement_dir}/00_baseline_file_list.txt"

  용도:
    - "Compliance patch-verify: 이전 Finding 목록 참조"
    - "Compliance delta-scan: commit_hash 기준 git diff + 파일 커버리지 대조"
    - "Compliance full-reaudit: 이전 결과 비교 기준"
```

---

