// 글 쓸 수 있는 캠퍼스 게시판 (게시판 화면, 글쓰기 화면에서 같이 씀)
// 내 집 정보(지금 사는 집)의 캠퍼스, 내 집 정보에 캠퍼스가 없으면 가입할 때 고른 캠퍼스
// board_server 글 작성(POST /api/posts)에서도 같은 기준으로 막음
import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { api } from "./api";

export const CAMPUS_NAME = { gajwa: "가좌", chilam: "칠암" };

function validCampus(value) {
  return value === "gajwa" || value === "chilam" ? value : null;
}

// 글 못 쓰는 게시판을 골랐을 때 안내 문구
export function boardCampusNotice(campus) {
  const name = CAMPUS_NAME[campus];
  return "내 집 정보가 " + name + "캠퍼스라 " + name + "동 게시판에만 글을 쓸 수 있어요";
}

// 화면이 보일 때마다 다시 확인 (내 집 정보를 고치고 돌아와도 맞게), 모르면 null
export function useBoardCampus(user) {
  const [campus, setCampus] = useState(null);

  useFocusEffect(useCallback(function () {
    let alive = true;
    if (!user || !user.id) {
      setCampus(null);
      return;
    }
    const fallback = validCampus(user.campus);
    api("/api/residences/current")
      .then(function (home) {
        if (alive) setCampus(validCampus(home && home.campus) || fallback);
      })
      .catch(function () {
        if (alive) setCampus(fallback);
      });
    return function () { alive = false; };
  }, [user]));

  return campus;
}
