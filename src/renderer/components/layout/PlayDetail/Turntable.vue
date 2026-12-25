<template lang="pug">
div(:class="$style.stage")
  div(
    :class="$style.deck"
    role="button"
    tabindex="0"
    :aria-label="isPlay ? $t('player__pause') : $t('player__play')"
    @click="togglePlay"
    @keydown.enter.prevent="togglePlay"
    @keydown.space.prevent="togglePlay"
  )
    div(:class="[$style.record, { [$style.playing]: isPlay }]" aria-hidden="true")
      div(:class="$style.label")
        img(:src="musicInfo.pic || appIcon" decoding="async" @error="handleImageError")
        span(:class="$style.spindle")
    //- static light reflection: does not rotate with the record, rasterized once
    span(:class="$style.sheen" aria-hidden="true")
    svg(:class="[$style.tonearm, { [$style.tonearmPlaying]: isPlay }]" viewBox="0 0 240 240" aria-hidden="true")
      defs
        linearGradient(id="lxTonearmMetal" x1="0" y1="0" x2="1" y2="1")
          stop(offset="0%" stop-color="var(--tt-metal-hi)")
          stop(offset="50%" stop-color="var(--tt-metal-mid)")
          stop(offset="100%" stop-color="var(--tt-metal-lo)")
        radialGradient(id="lxTonearmBase" cx="38%" cy="32%" r="68%")
          stop(offset="0%" stop-color="var(--tt-base-hi)")
          stop(offset="65%" stop-color="var(--tt-base-mid)")
          stop(offset="100%" stop-color="var(--tt-base-lo)")
        linearGradient(id="lxTonearmHead" x1="0" y1="0" x2="1" y2="1")
          stop(offset="0%" stop-color="var(--tt-head-hi)")
          stop(offset="100%" stop-color="var(--tt-head-lo)")
      //- Stationary plinth mount ring directly above the record center (12 o'clock)
      circle(cx="48" cy="48" r="24" fill="url(#lxTonearmBase)" stroke="var(--tt-base-stroke)" stroke-width="1.5")
      circle(cx="48" cy="48" r="17.5" fill="none" stroke="var(--tt-base-groove)" stroke-width="1.2")
      //- Rotating gimbal + counterweight + curved arm + headshell
      g(:class="$style.tonearmAssembly")
        //- Rear counterweight stub & machined cylinder along upper arm axis
        line(x1="48" y1="48" x2="22" y2="23" stroke="url(#lxTonearmMetal)" stroke-width="5" stroke-linecap="round")
        g(transform="translate(27 28) rotate(-46)")
          rect(x="-8.5" y="-9.5" width="17" height="19" rx="4" fill="url(#lxTonearmHead)")
          line(x1="-8" y1="-3" x2="8" y2="-3" stroke="var(--tt-metal-hi)" stroke-opacity=".32" stroke-width="1")
          line(x1="-8" y1="3.5" x2="8" y2="3.5" stroke="var(--tt-metal-hi)" stroke-opacity=".22" stroke-width="1")
        //- Main brushed metallic arm tube curving gracefully onto the 2 o'clock groove
        path(d="M 48 48 L 142 138 Q 158 153 166 192" fill="none" stroke="url(#lxTonearmMetal)" stroke-width="6" stroke-linecap="round")
        path(d="M 50 47 L 143 136 Q 158 151 166.5 189" fill="none" stroke="#fff" stroke-opacity=".44" stroke-width="1.3" stroke-linecap="round")
        //- Gimbal pivot cap
        circle(cx="48" cy="48" r="12.5" fill="url(#lxTonearmBase)" stroke="var(--tt-base-stroke)" stroke-width="1.2")
        circle(cx="48" cy="48" r="4.5" fill="var(--tt-pin)")
        //- Headshell & finger lift aligned tangentially with the vinyl groove
        g(transform="translate(166 192) rotate(-14)")
          rect(x="-4" y="-3" width="8" height="6" rx="1.5" fill="var(--tt-collar)")
          path(d="M 7.5 10 Q 15 12 16.5 18.5" fill="none" stroke="url(#lxTonearmMetal)" stroke-width="2.2" stroke-linecap="round")
          rect(x="-8.5" y="2" width="17" height="28" rx="4" fill="url(#lxTonearmHead)")
          rect(x="-5.5" y="6" width="3" height="19" rx="1.5" fill="#fff" fill-opacity=".16")
          rect(x="-4.5" y="29" width="9" height="4.5" rx="1.5" fill="var(--pd-accent, var(--color-accent))")
</template>

<script setup>
import { togglePlay } from '@renderer/core/player'
import { isPlay, musicInfo } from '@renderer/store/player/state'
import { setMusicInfo } from '@renderer/store/player/action'
import appIcon from '@renderer/assets/images/icon.svg'

const handleImageError = () => {
  setMusicInfo({ pic: null })
}
</script>

<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.stage {
  position: relative;
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 0;
  isolation: isolate;
  container-type: size;
}

.deck {
  --tt-metal-hi: #f1f3f2;
  --tt-metal-mid: #b9c0bd;
  --tt-metal-lo: #7b8380;
  --tt-base-hi: #f6f7f6;
  --tt-base-mid: #d6dbd9;
  --tt-base-lo: #a6aeab;
  --tt-base-stroke: rgba(0, 0, 0, .12);
  --tt-base-groove: rgba(0, 0, 0, .09);
  --tt-head-hi: #4b514f;
  --tt-head-lo: #232726;
  --tt-collar: #8c9390;
  --tt-pin: #6d7572;

  position: relative;
  // Lower than the middle, for the arm that stands above the record.
  top: 4.5cqh;
  width: min(82cqw, 512px, 66cqh);
  aspect-ratio: 1;
  display: grid;
  place-items: center;
  border-radius: 50%;
  cursor: pointer;
  background:
    radial-gradient(circle at 34% 28%, rgba(255, 255, 255, .28), transparent 42%),
    color-mix(in srgb, var(--pd-accent, var(--color-accent)) 8%, rgba(255, 255, 255, .36));
  box-shadow:
    inset 0 0 0 1px rgba(255, 255, 255, .42),
    0 20px 52px rgba(0, 0, 0, .14);
  transition: transform 200ms ease;

  :global(.theme-dark) & {
    --tt-metal-hi: #c8cfcc;
    --tt-metal-mid: #858d8a;
    --tt-metal-lo: #505754;
    --tt-base-hi: #6c7370;
    --tt-base-mid: #474d4a;
    --tt-base-lo: #2e3331;
    --tt-base-stroke: rgba(255, 255, 255, .14);
    --tt-base-groove: rgba(0, 0, 0, .35);
    --tt-head-hi: #3c4240;
    --tt-head-lo: #171a19;
    --tt-collar: #676f6c;
    --tt-pin: #a2aaa7;

    background:
      radial-gradient(circle at 34% 28%, rgba(255, 255, 255, .12), transparent 36%),
      color-mix(in srgb, var(--pd-accent, var(--color-accent)) 12%, rgba(255, 255, 255, .05));
    box-shadow:
      inset 0 0 0 1px rgba(255, 255, 255, .1),
      0 22px 54px rgba(0, 0, 0, .32);
  }

  &:hover {
    transform: translateY(-2px);
  }

  &:active {
    transform: scale(.99);
  }

  &:focus-visible {
    outline: 2px solid var(--pd-accent, var(--color-accent));
    outline-offset: 8px;
  }
}

.sheen {
  position: absolute;
  inset: 3%;
  border-radius: 50%;
  pointer-events: none;
  background:
    conic-gradient(from 210deg,
      transparent 0deg,
      rgba(255, 255, 255, .08) 22deg,
      transparent 52deg,
      transparent 180deg,
      rgba(255, 255, 255, .06) 204deg,
      transparent 236deg);
  -webkit-mask-image: radial-gradient(circle, transparent 0 33%, #000 34%);
}

.record {
  position: relative;
  width: 94%;
  aspect-ratio: 1;
  border-radius: 50%;
  background:
    repeating-radial-gradient(circle at center, transparent 0 3px, rgba(255, 255, 255, .035) 4px, transparent 5px 7px),
    radial-gradient(circle at 36% 30%, #303332 0, #121514 42%, #050706 72%, #1d211f 100%);
  box-shadow:
    inset 0 0 0 1px rgba(255, 255, 255, .1),
    inset 0 0 38px rgba(0, 0, 0, .72),
    0 10px 24px rgba(0, 0, 0, .32);
  // stepped at ~30fps (540 steps / 18s): visually smooth for a slow spin but
  // produces half the compositor frames of a free-running 60fps animation
  animation: recordSpin 18s steps(540) infinite;
  animation-play-state: paused;

  &::before {
    content: '';
    position: absolute;
    inset: 4%;
    border: 1px solid rgba(255, 255, 255, .045);
    border-radius: inherit;
    box-shadow:
      0 0 0 7px rgba(0, 0, 0, .08),
      0 0 0 15px rgba(255, 255, 255, .018),
      0 0 0 24px rgba(0, 0, 0, .08);
  }
}

.playing {
  animation-play-state: running;
}

.label {
  position: absolute;
  inset: 19%;
  overflow: hidden;
  border-radius: 50%; // nothing light below the picture: it would show as a bright rim, dotted while the record turns
  box-shadow:
    0 0 0 5px rgba(0, 0, 0, .3),
    inset 0 0 18px rgba(0, 0, 0, .16);

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
}

.spindle {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 9px;
  height: 9px;
  border: 2px solid rgba(255, 255, 255, .72);
  border-radius: 50%;
  background: radial-gradient(circle at 35% 35%, #c5cbc8, #6b7470);
  box-shadow: 0 1px 4px rgba(0, 0, 0, .42);
  transform: translate(-50%, -50%);
}

// Anchored directly above the center of .deck (12 o'clock): swings up-right off
// the record when paused and drops onto the 2 o'clock vinyl groove when playing.
.tonearm {
  position: absolute;
  z-index: 3;
  top: -27.8%;
  left: 38.2%;
  width: 59%;
  height: 59%;
  overflow: visible;
  pointer-events: none;
  filter: drop-shadow(0 6px 10px rgba(0, 0, 0, .18));
}

.tonearmAssembly {
  transform: rotate(-24deg);
  transform-origin: 48px 48px;
  transition: transform 420ms cubic-bezier(.22, .8, .28, 1);
}

.tonearmPlaying .tonearmAssembly {
  transform: rotate(0deg);
}

@keyframes recordSpin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .record {
    animation: none;
  }

  .tonearmAssembly {
    transition: none;
  }
}
</style>
