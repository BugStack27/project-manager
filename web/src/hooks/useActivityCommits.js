import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

/**
 * 统计页提交明细：抽屉打开且有区间时懒加载，范围 / 项目变化自动重取，可手动重试。
 * 用递增序号丢弃过期响应：快速切范围时，先回的结果不能盖掉后发的请求。
 * projectIds 为 null 表示全部项目，数组（含空数组）表示选中集合；用 idsKey 做依赖，
 * 避免上层每次重建数组时触发重复请求。
 */
export function useActivityCommits({ open, since, until, projectIds }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const seq = useRef(0);

  const idsKey = projectIds == null ? 'ALL' : 'IDS:' + projectIds.join(',');
  const idsRef = useRef(projectIds);
  idsRef.current = projectIds;

  const fetchCommits = useCallback(async () => {
    if (!since || !until) return;
    const my = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.gitActivityCommits(since, until, idsRef.current);
      if (my === seq.current) setData(res);
    } catch (e) {
      if (my === seq.current) {
        setError(e.message || '读取提交明细失败');
        setData(null);
      }
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [since, until, idsKey]);

  useEffect(() => {
    if (!open) return;
    fetchCommits();
  }, [open, fetchCommits]);

  return { data, loading, error, reload: fetchCommits };
}
