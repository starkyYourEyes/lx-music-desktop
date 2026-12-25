/** 1.25 → "1.25×" */
export const formatRate = (rate: number) => `${Number(rate.toFixed(2))}×`

export const setRate = (rate: number) => {
  window.app_event.setPlaybackRate(Math.round(rate * 100) / 100)
}
