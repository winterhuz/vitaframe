const el = id => document.getElementById(id);
export const bmiModels = ['attention_shift', 'resnet152_3d', 'mean_pool'];

export function showReading(result) {
  if (result.status === 'slow') {
    el('apiStatus').textContent = '等待 BMI 伺服器回應';
    return;
  }
  const values = new Map((result.results || []).map(item => [item.name, item.value]));
  for (const name of bmiModels) {
    const value = values.get(name);
    el(name).textContent = Number.isFinite(value) ? value.toFixed(1) : '—';
  }
  const progress = (result.collected ?? 0) + ' / 600 幀';
  el('apiStatus').textContent = result.status === 'no_face' ? '未偵測到臉部，請重新取樣' :
    result.status === 'ready' ? '上次完整片段的 BMI · 下段 ' + progress : '正在收集臉部影格 · ' + progress;
}
