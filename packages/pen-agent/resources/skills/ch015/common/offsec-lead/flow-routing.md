> 로드 시점: 시작 시 Standard/Parallel/Large Scale/Targeted/Compliance 선택. [진입점](../../../../agents/offsec/offsec-lead.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## flow-routing

```yaml

Parallel_Flow:
  description: "멀티 컴포넌트 프로젝트 — 독립 세션 + 교차 검증"
  trigger: "CISO로부터 병렬 분석 지시 수신"
  protocol: "skills/ch015/common/parallel-analysis.md (필요 시 Read로 로드)"
  후속: "Verify 완료 후 Pentest/Red Team은 Standard_Flow와 동일하게 연계"

Large_Scale_Flow:
  description: "대규모 프로젝트 — 3-Tier Scanning + 모델 라우팅 + 배치 실행"
  trigger: "기본 workload 스캔 후 fanout_decision.flow에 따름: 서브프로젝트 5개+ / 유효 파일 500개+ / 유효 LOC 100K+ / --large-scale"
  protocol: "skills/ch015/common/large-scale-flow.md (필요 시 Read로 로드)"

Targeted_Flow:
  description: "특정 에이전트만 직접 호출 시"
  action: "해당 에이전트만 실행, 피드백 루프 생략"

Compliance_Flow:
  description: "이행점검 (이전 보고서 대비 패치 상태 확인)"
  trigger: "CISO로부터 이행점검 지시 수신"
  agent: agents/offsec/va-auditor.md

  mode_routing:
    patch-verify:
      command: "commands/compliance.md --mode patch-verify"
      scope: "이전 Finding 패치 확인만. 신규 취약점 탐색 없음."
      skills_loaded:
        - "skills/ch015/offsec/va/SKILL.md (코어 + 아래 참조 필수)"
        - "skills/ch015/offsec/va/references/finding-structure.md"
        - "skills/ch015/offsec/va/references/scoring.md"
        - "skills/ch015/common/compensating-control.md"
    delta-scan:
      command: "commands/compliance.md --mode delta-scan"
      scope: "패치 확인 + git diff 범위 내 신규 취약점 탐색"
      baseline: "{engagement_dir}/00_baseline_snapshot.yaml"
      skills_loaded:
        - "skills/ch015/offsec/va/SKILL.md (코어 + 아래 참조 필수)"
        - "skills/ch015/offsec/va/references/finding-structure.md"
        - "skills/ch015/offsec/va/references/scoring.md"
        - "skills/ch015/offsec/va/references/self-verification.md"
        - "skills/ch015/common/compensating-control.md"
        - "knowledge-base/tier1-dimensions/{변경 파일 관련 차원만}"
    full-reaudit:
      action: "Standard_Flow로 전환 — 전수 VA 실행 + 새 Baseline Snapshot 생성"

  default_mode: "patch-verify"
  input: "이전 보고서 경로 + 대상 소스코드 + mode 파라미터"
  output: "이행점검 보고서 (모드 명시)"
  note: |
    기본 모드는 patch-verify (가장 안전, 최소 개발자 피로).
    CISO가 모드를 지정하지 않으면 patch-verify로 실행.
    full-reaudit는 Standard_Flow로 전환하여 새 Baseline도 생성한다.
```
