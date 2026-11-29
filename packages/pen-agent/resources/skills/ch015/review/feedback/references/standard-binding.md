> 로드 시점: Phase 2, 관련 위협의 표준/규제 근거 매핑. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 2: Standard Binding (표준·규제 바인딩)

```yaml
목적: "Phase 1에서 식별된 위협별로 적용 가능한 글로벌 표준·규제를 바인딩한다"

Step_2_1_표준_레지스트리_로드:
  action: "knowledge-base/standards/registry.yaml Read"
  내용: "도메인 → 표준 매핑 인덱스"
  Unload: "tier2-overlay 파일 (Phase 1에서 시드 추출 완료)"

Step_2_2_표준_매핑:
  절차:
    - "도메인 × 위협 차원 조합으로 적용 표준 목록 결정"
    - "매칭된 표준 YAML 파일만 조건부 Read (2-4개)"
    - "각 표준의 requirements 중 Phase 1 위협에 해당하는 항목 추출"
  Loading_Rule: "registry.yaml에서 매칭된 표준 파일만 Read. 전체 로드 금지"

Step_2_3_규제_바인딩:
  절차:
    - "관할에 따라 privacy-regulations.yaml 추가 로드"
    - "도메인별 산업 규제 적용 (결제→PCI, 금융→AML/CFT, 의료→HIPAA)"
  예시:
    jurisdiction_uae: "UAE Federal Decree-Law 45/2021 요건 추출"
    jurisdiction_eu: "GDPR 요건 추출"
    jurisdiction_kr: "개인정보보호법, 전자금융거래법 요건 추출"

Step_2_4_위협_표준_바인딩_테이블:
  출력_형식:
    per_threat:
      threat_ref: "Phase 1 위협 ID"
      section_ref: "원본 문서 섹션"
      applicable_standards:
        - standard: "PCI DSS 4.0.1"
          clause: "Req 3.5.1"
          requirement_summary: "저장 PAN 암호화"
        - standard: "NIST SP 800-175B"
          clause: "§4.2"
          requirement_summary: "AES-256 이상 대칭 암호"
      cwe_mapping: ["CWE-311", "CWE-327"]
      owasp_mapping: ["A02:2021"]
  병합_규칙:
    - "동일 위협에 복수 표준 적용 시 가장 엄격한 기준"
    - "표준 간 충돌 시 최신·최엄격 우선"
```

---

