---
name: pen-agent-status
description: "사용자가 지정한 code-pentester 실행 결과나 engagement의 현재 진행 상태를 읽기 전용으로 확인할 때 사용한다."
---

# pen-agent-status

먼저 [실행 계약](../../runtime.md)을 읽고 이 세션에서 가능한 실행 범위를 적용한다.

지정된 기존 결과만 조회한다. 진단을 시작하거나 상태 파일을 생성·수정하지 않는다. DB 어댑터가 없으면 문서로 확인한 상태와 조회 불가 상태를 구분한다.

[원본 명령](../../resources/commands/status.md)은 작업 범위·입력·출력 형식의 참고다. Codex/Claude 전용 위임·바인딩·게이트 절차는 실행 계약에 따라 지원 여부를 구분한다.
