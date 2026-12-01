import { createMidiKnobs } from './midi-tool-knobs.js';
import { createMidiToolOutput } from './midi-tool-output.js';

const CC_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const DRUM_PADS = [
    { name: 'Kick', note: 36, key: '1' },
    { name: 'Snare', note: 38, key: '2' },
    { name: 'C.Hat', note: 42, key: '3' },
    { name: 'O.Hat', note: 46, key: '4' },
    { name: 'L.Tom', note: 41, key: 'q' },
    { name: 'M.Tom', note: 47, key: 'w' },
    { name: 'Clap', note: 39, key: 'e' },
    { name: 'Ride', note: 51, key: 'r' }
];
const KEY_TO_PAD = Object.fromEntries(DRUM_PADS.map((pad, index) => [pad.key.toLowerCase(), index]));

const midi = createMidiToolOutput({
    statusEl: document.getElementById('status'),
    channelEl: document.getElementById('channel')
});

const activePads = new Set();
const padElements = {};

function triggerPad(index) {
    if (activePads.has(index)) return;
    const velocity = parseInt(document.getElementById('velocity').value, 10);
    midi.sendNoteOn(DRUM_PADS[index].note, velocity);
    activePads.add(index);
    padElements[index]?.classList.add('active');
}

function releasePad(index) {
    if (!activePads.has(index)) return;
    midi.sendNoteOff(DRUM_PADS[index].note);
    activePads.delete(index);
    padElements[index]?.classList.remove('active');
}

function createDrumPads() {
    const container = document.getElementById('drumPads');
    DRUM_PADS.forEach((pad, index) => {
        const padEl = document.createElement('div');
        padEl.className = 'drum-pad';
        padEl.dataset.note = pad.note;
        padEl.dataset.index = index;

        const nameEl = document.createElement('span');
        nameEl.className = 'pad-name';
        nameEl.textContent = pad.name;
        const noteEl = document.createElement('span');
        noteEl.className = 'pad-note';
        noteEl.textContent = `Note ${pad.note}`;
        const keyEl = document.createElement('span');
        keyEl.className = 'pad-key';
        keyEl.textContent = `[${pad.key.toUpperCase()}]`;
        padEl.append(nameEl, noteEl, keyEl);

        padElements[index] = padEl;
        container.appendChild(padEl);

        padEl.addEventListener('mousedown', event => {
            event.preventDefault();
            triggerPad(index);
        });
        padEl.addEventListener('mouseup', () => releasePad(index));
        padEl.addEventListener('mouseleave', () => {
            if (activePads.has(index)) releasePad(index);
        });
    });
}

document.addEventListener('keydown', event => {
    if (event.repeat) return;
    const padIndex = KEY_TO_PAD[event.key.toLowerCase()];
    if (padIndex !== undefined) {
        event.preventDefault();
        triggerPad(padIndex);
    }
});

document.addEventListener('keyup', event => {
    const padIndex = KEY_TO_PAD[event.key.toLowerCase()];
    if (padIndex !== undefined) releasePad(padIndex);
});

createDrumPads();
createMidiKnobs(document.getElementById('knobs'), CC_NUMBERS, midi.sendCC);
void midi.init();
