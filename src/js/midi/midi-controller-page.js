import { createMidiKnobs } from './midi-tool-knobs.js';
import { createMidiToolOutput } from './midi-tool-output.js';

const CC_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const WHITE_NOTES = [0, 2, 4, 5, 7, 9, 11];
const NOTE_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const BLACK_KEY_OFFSETS = [
    { semitone: 1, whiteKeyIndex: 0 },
    { semitone: 3, whiteKeyIndex: 1 },
    { semitone: 6, whiteKeyIndex: 3 },
    { semitone: 8, whiteKeyIndex: 4 },
    { semitone: 10, whiteKeyIndex: 5 }
];
const KEY_MAP = {
    a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7,
    y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15
};

const midi = createMidiToolOutput({
    statusEl: document.getElementById('status'),
    channelEl: document.getElementById('channel')
});

const activeNotes = new Set();
const keyElements = {};

function getMidiNote(semitone) {
    const octave = parseInt(document.getElementById('octave').value, 10);
    return (octave + 1) * 12 + semitone;
}

function noteOn(semitone) {
    if (activeNotes.has(semitone)) return;
    const velocity = parseInt(document.getElementById('velocity').value, 10);
    midi.sendNoteOn(getMidiNote(semitone), velocity);
    activeNotes.add(semitone);
    keyElements[semitone]?.classList.add('active');
}

function noteOff(semitone) {
    if (!activeNotes.has(semitone)) return;
    midi.sendNoteOff(getMidiNote(semitone));
    activeNotes.delete(semitone);
    keyElements[semitone]?.classList.remove('active');
}

function setupKeyEvents(keyElement, semitone) {
    keyElement.addEventListener('mousedown', event => {
        event.preventDefault();
        noteOn(semitone);
    });
    keyElement.addEventListener('mouseup', () => noteOff(semitone));
    keyElement.addEventListener('mouseleave', () => {
        if (activeNotes.has(semitone)) noteOff(semitone);
    });
    keyElement.addEventListener('mouseenter', event => {
        if (event.buttons === 1) noteOn(semitone);
    });
}

function createKeyboard() {
    const container = document.getElementById('keyboard');
    const innerDiv = document.createElement('div');
    innerDiv.className = 'keyboard-inner';
    const whiteKeyWidth = 38;

    for (let octave = 0; octave < 2; octave++) {
        WHITE_NOTES.forEach((semitone, index) => {
            const key = document.createElement('div');
            key.className = 'white-key';
            const actualSemitone = semitone + octave * 12;
            key.dataset.semitone = actualSemitone;
            const label = document.createElement('span');
            label.textContent = `${NOTE_NAMES[index]}${octave === 0 ? '' : "'"}`;
            key.appendChild(label);
            innerDiv.appendChild(key);
            keyElements[actualSemitone] = key;
            setupKeyEvents(key, actualSemitone);
        });
    }

    for (let octave = 0; octave < 2; octave++) {
        const octaveOffset = octave * 7 * whiteKeyWidth;
        BLACK_KEY_OFFSETS.forEach(({ semitone, whiteKeyIndex }) => {
            const key = document.createElement('div');
            key.className = 'black-key';
            const actualSemitone = semitone + octave * 12;
            key.dataset.semitone = actualSemitone;
            key.style.left = `${octaveOffset + (whiteKeyIndex + 1) * whiteKeyWidth - 13}px`;
            innerDiv.appendChild(key);
            keyElements[actualSemitone] = key;
            setupKeyEvents(key, actualSemitone);
        });
    }

    container.appendChild(innerDiv);
}

document.addEventListener('keydown', event => {
    if (event.repeat) return;
    const key = event.key.toLowerCase();
    const semitone = KEY_MAP[key];
    if (semitone !== undefined) {
        event.preventDefault();
        noteOn(semitone);
    }
    if (key === 'z') {
        const octaveInput = document.getElementById('octave');
        octaveInput.value = Math.max(0, parseInt(octaveInput.value, 10) - 1);
    }
    if (key === 'x') {
        const octaveInput = document.getElementById('octave');
        octaveInput.value = Math.min(8, parseInt(octaveInput.value, 10) + 1);
    }
});

document.addEventListener('keyup', event => {
    const semitone = KEY_MAP[event.key.toLowerCase()];
    if (semitone !== undefined) noteOff(semitone);
});

createMidiKnobs(document.getElementById('knobs'), CC_NUMBERS, midi.sendCC);
createKeyboard();
void midi.init();
