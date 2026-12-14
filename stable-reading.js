// A continuous, high-quality heart-rate window; never bridge a lost face or low SQI.
export class StableHeartRate {
  constructor() { this.reset(); }
  reset() { this.samples = []; }
  add(time, heartRate, sqi) {
    if (!Number.isFinite(heartRate) || heartRate < 40 || heartRate > 220 ||
        !Number.isFinite(sqi) || sqi <= 0.38) {
      this.reset();
      return null;
    }
    const last = this.samples.at(-1);
    if (last && time - last.time > 1500) this.reset();
    this.samples.push({ time, value: heartRate });
    this.samples = this.samples.filter(sample => time - sample.time <= 10000);
    if (this.samples.length < 12 || time - this.samples[0].time < 7000) return null;
    const values = this.samples.map(sample => sample.value).sort((a, b) => a - b);
    const median = values[Math.floor(values.length / 2)];
    if (values.at(-1) - values[0] > 6 ||
        values.filter(value => Math.abs(value - median) <= 3).length < Math.ceil(values.length * 0.8)) return null;
    return Math.round(median * 10) / 10;
  }
}

export function completedBmi(result) {
  if (result.status !== 'ready') return null;
  const values = Object.fromEntries((result.results || []).map(item => [item.name, item.value]));
  const names = ['attention_shift', 'resnet152_3d', 'mean_pool'];
  if (!names.every(name => Number.isFinite(values[name]) && values[name] >= 10 && values[name] <= 60)) return null;
  return Object.fromEntries(names.map(name => [name, Math.round(values[name] * 10) / 10]));
}

