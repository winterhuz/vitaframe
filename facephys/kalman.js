export class KalmanFilter1D {
    constructor(initialValue, processNoise = 1e-2, measurementNoise = 5e-1) {
        this.x = initialValue; 
        this.p = 1.0;          
        this.q = processNoise;
        this.r = measurementNoise;
    }
    update(measurement) {
        const p_pred = this.p + this.q;
        const k = p_pred / (p_pred + this.r);
        this.x = this.x + k * (measurement - this.x);
        this.p = (1 - k) * p_pred;
        return this.x;
    }
}