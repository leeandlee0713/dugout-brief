# DUGOUT BRIEF

개인용 KBO·MLB 분석 사이트. GitHub Pages로 제공되고, GitHub Actions(`update-data`)가 매시간 KBO 기록실·MLB Stats API·구글 뉴스에서 데이터를 받아 `data/`를 갱신합니다.

- 수동 갱신: Actions 탭 → update-data → Run workflow
- 수집 상태: `data/status.json`


## 고교야구 집계

- `scripts/hs-analysis.mjs`: KBSA 완료 경기로 전체·전국대회·주말리그 Elo를 각각 계산합니다. 시작 1500, K 24, 점수 차 로그 보정과 8강 이상 가중치 1.25를 적용합니다. 동일 날짜는 공식 경기 ID 순서로 처리합니다.
- `data/hs_games.json`: 반영된 경기와 공식 경기 ID. `data/hs_details.json`: 선수별 전국대회·주말리그 기록. `meta.hsCoverage`: 집계 범위와 건수.
- 권역 필터는 해당 시즌 주말리그 편성 기준입니다. 지역 간 맞대결이 적으므로 Elo를 공식 순위로 해석하지 않습니다.
- 고교 선수의 선발·구원 역할은 등판당 이닝을 이용한 추정입니다. 수집하지 않은 선발 등판·홀드·세이브·QS를 0으로 표시하지 않습니다.

## 소개글·교정

`data/editorial.json`은 2026년 12월 5일 스카우팅 리포트 문체로 다시 쓴 개별 소개(174명), 출처, 공통 요약 문장을 담습니다. 개별 소개는 해당 선수의 소속·핵심 기록이 원고 작성 시점과 일치할 때 표시하고, 기록이 바뀌면 최신 기록 요약으로 대체합니다. 미확인 계약·수상·부상·수비 평가를 추가하지 않습니다. 공식 기록은 KBO·KBSA·MLB·NPB, 확인한 별명은 공개 커뮤니티, 경기 영상은 KBSA 공식 인스타그램을 참고했습니다.

검사: `node scripts/check.mjs` (외부 요청 없음). Elo 재현성과 점수 총합, 선수별 대회 구분 합계, 전체 선수·팀 페이지 생성, 연령 필터와 소개글 갱신 처리를 검사합니다.

## 드래프트·전문가 순위

- `data/drafts.json`: 2027 KBO 신인 드래프트(110명, 고교 기록과 매칭한 `hsId` 포함)와 2026 NPB 드래프트(127명)를 손으로 정리한 결과, 고교 티어 대비 분석 기록(`kbo.analysis`).
- `data/draft_mlb.json`: `scripts/draft.mjs`가 MLB Stats API에서 받는 MLB 드래프트 전체 명단. 드래프트가 끝난 뒤에는 바뀌지 않으므로 파일이 없을 때나 `ONLY=draft`로 실행할 때만 받습니다.
- `data/prospects.json`: 실제 전문가 순위. MLB Pipeline Top 100(20-80 등급), 高校野球ドットコム 고교생 드래프트 기대도 Best 40, 국내 기사(이투데이·머니투데이)의 드래프트 전 평가. 원문 리포트를 옮기지 않고 등급·요약·원문 링크만 싣습니다.
