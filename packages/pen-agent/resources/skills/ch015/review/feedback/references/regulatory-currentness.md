> 로드 시점: 규제 관련 Phase 2~3, 상담 포함 최신성 확인. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

### Consultation Regulatory Currentness Gate

```yaml
목적: "변동 가능성이 큰 법·규제 답변을 knowledge-base 기억만으로 확정하지 않는다"
적용_대상:
  - "신고 의무, 신고 시한, 감독기관, 과징금/벌칙, 법적 제재"
  - "jurisdiction_specific 규제 판단"
  - "인시던트_판단, 컴플라이언스_체크, 규정_간_갭 패턴"
필수_절차:
  1_기준일_명시:
    - "답변에 '기준일: YYYY-MM-DD'를 포함한다"
  2_공식_출처_확인:
    - "정부/감독기관/표준기관 원문 또는 공식 FAQ를 우선 확인"
    - "내장 knowledge-base는 보조 근거로만 사용"
    - "공식 출처 확인이 가능하면 출처명과 URL/path를 명시"
  3_확인_불가_처리:
    - "네트워크·출처 접근 불가 시 단정 표현 금지"
    - "'확인 필요', '법무팀 확인 권장', '기술 관점 참고 정보'를 명시"
    - "신고 필요/불필요를 확정하지 않고 조건부 판단으로 답변"
  4_출력_필드:
    regulatory_sources:
      - name: "공식 출처명"
        url_or_path: "URL 또는 knowledge-base path"
        checked_at: "YYYY-MM-DD"
        confidence: "official_confirmed | kb_only | unverified"
금지:
  - "오래된 knowledge-base만으로 신고 시한·제재 확정"
  - "출처 확인 없이 '반드시 신고해야 합니다'처럼 단정"
  - "법률 자문처럼 해석"
```

---

