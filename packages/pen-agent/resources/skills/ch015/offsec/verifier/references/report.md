> 로드 시점: R5, 검증 보고서 작성 및 차단 시 보완 주체 확인. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase R5: Verification Report (검증 보고서)

```yaml
R5_Methodology:
  template: "templates/verify-report.template.md"
  필수_섹션:
    - "Section 1: Autonomous Discovery Summary (R0.5) — V-xxx 목록 + 차원별 커버리지"
    - "Section 2: Evidence Audit — Observed/Unverified/Invalidated 분류표"
    - "Section 3: Severity Adjustments — 조정 사유 + 의존성 영향"
    - "Section 4: Missing Findings — Autonomous_Only + 교차 분석 결과"
    - "Section 5: Revised Assessment — 재계산 Score + Composite Pass"
    - "Section 6: Gap Diff (R4) — Over_Confidence_Gate 결과"
    - "Section 7: Recommendations — 수정 우선순위 + Keystone Finding"
  regulatory: "skills/ch015/offsec/va/regulatory.md 참조 (regulated 레벨 시)"
```

> **Report Gate 주의 (능동 발행 / 훅 보조)**: 최종 발행은 CISO/Lead의 책임이다.
> 오케스트레이터는 전체 초안을 저장한 뒤 `native-agent.cjs gate report --engagement-dir ... --report ...`로
> canonical 입력과 본문을 검사하고, `native-agent.cjs publish DRAFT FINAL`로 재검사 후 발행한다.
> 상세 명령은 [공통 실행 계약](../../../../../scripts/install/native-execution.md)을 따른다.
> Verifier는 이 최종 발행 명령을 실행하지 않고 자신의 R5 산출물을 Lead에 반환한다.
> PreToolUse 훅(hooks/report-gate-hook.js)이 활성화되면 `02_verify_result-1st.md` 같은
> 중간 보고서의 Write/Edit도 검사한다. 중간 산출물 검사는 최종 발행 승인과 다르다.
> 차단(exit 2)되면 파일명 변경이나
> Bash 리다이렉트로 우회하지 말 것 — Verifier 산출물 파일명은 SoD 화이트리스트
> (verify-invariants.js VERIFIER_OUTPUT_PATTERNS)와도 배선되어 있어 임의 변경 금지.
> 누락 산출물의 보완 주체는 raw ledger는 VA Phase 4.7, classification은 OffSec Lead
> Convergence이므로, blocker 사유를 반환 메시지로 Lead에 보고하고 보완 후 재시도한다.

---
