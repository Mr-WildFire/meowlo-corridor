import { Button, Color, EditBox, EventMouse, EventTouch, Graphics, Node } from 'cc';
import { locale } from '../core/Locale';
import { MusicDifficulty } from './LevelConfig';
import { Theme, addLabel, makeNode } from './UiKit';
import { UiFonts } from './UiFonts';

export interface CustomOptions {
    cols: number;
    rows: number;
    fragments: number;
    itemCount: number;
    seedMode: 'random' | 'fixed';
    seed: number;
    song: 'random' | MusicDifficulty;
}

const SIZES = [
    { cols: 7, rows: 7 },
    { cols: 9, rows: 9 },
    { cols: 11, rows: 13 },
    { cols: 13, rows: 17 },
    { cols: 15, rows: 19 },
    { cols: 17, rows: 21 },
    { cols: 19, rows: 23 },
    { cols: 21, rows: 27 },
    { cols: 23, rows: 29 },
    { cols: 25, rows: 31 },
];
const FRAGMENTS = [2, 3, 4, 5, 6];
const ITEMS = [4, 6, 8, 10, 12, 14, 16, 18, 20];
const SONGS: Array<'random' | MusicDifficulty> = ['random', 'easy', 'normal', 'hard'];

/** Fourth mode: a configurable run with size/items/seed/song. */
export class CustomMenuView {
    private readonly root: Node;
    private sizeIndex = 4;
    private fragmentIndex = 2;
    private itemIndex = 4;
    private songIndex = 0;
    private seed = 3183330304;
    private valueLabels: Record<string, ReturnType<typeof addLabel>> = {};
    private seedEdit: EditBox | null = null;
    private songValueLabel: ReturnType<typeof addLabel> | null = null;
    private songDropdown: Node | null = null;
    private started = false;

    constructor(
        parent: Node,
        private readonly screenW: number,
        private readonly screenH: number,
        private readonly onStart: (options: CustomOptions) => void,
        private readonly onBack: () => void,
    ) {
        this.root = makeNode('CustomMenuRoot', parent, 0, 0, screenW, screenH);
        const bg = this.root.addComponent(Graphics);
        bg.fillColor = new Color(5, 3, 10, 252);
        bg.rect(-screenW * 0.5, -screenH * 0.5, screenW, screenH);
        bg.fill();

        this.title();
        this.panel();
        this.actions();
    }

    private title(): void {
        const t = addLabel(this.root, 'CustomTitle', locale.t('custom.title'), 54, Theme.cream, 0, this.screenH * 0.5 - 125, 1000, 70);
        UiFonts.titleLabel(t);
        addLabel(this.root, 'CustomSub', locale.t('custom.subtitle'), 21, Theme.cyan, 0, this.screenH * 0.5 - 185, 1000, 38);
    }

    private panel(): void {
        const panel = makeNode('CustomPanel', this.root, 0, -35, 1120, 650);
        const g = panel.addComponent(Graphics);
        g.fillColor = new Color(12, 9, 18, 238);
        g.strokeColor = new Color(216, 178, 122, 100);
        g.lineWidth = 1;
        g.roundRect(-560, -325, 1120, 650, 26);
        g.fill();
        g.stroke();

        const rows: Array<{ key: string; label: string; get: () => string; prev: () => void; next: () => void }> = [
            {
                key: 'size', label: locale.t('custom.size'),
                get: () => `${SIZES[this.sizeIndex].cols} × ${SIZES[this.sizeIndex].rows}`,
                prev: () => { this.sizeIndex = (this.sizeIndex + SIZES.length - 1) % SIZES.length; },
                next: () => { this.sizeIndex = (this.sizeIndex + 1) % SIZES.length; },
            },
            {
                key: 'fragments', label: locale.t('custom.fragments'),
                get: () => String(FRAGMENTS[this.fragmentIndex]),
                prev: () => { this.fragmentIndex = (this.fragmentIndex + FRAGMENTS.length - 1) % FRAGMENTS.length; },
                next: () => { this.fragmentIndex = (this.fragmentIndex + 1) % FRAGMENTS.length; },
            },
            {
                key: 'items', label: locale.t('custom.items'),
                get: () => String(ITEMS[this.itemIndex]),
                prev: () => { this.itemIndex = (this.itemIndex + ITEMS.length - 1) % ITEMS.length; },
                next: () => { this.itemIndex = (this.itemIndex + 1) % ITEMS.length; },
            },
        ];

        rows.forEach((row, i) => this.addRow(panel, row.key, row.label, row.get, row.prev, row.next, 205 - i * 105));

        this.addSeedRow(panel, -110);
        this.addSongRow(panel, -215);
    }

    private addRow(
        panel: Node,
        key: string,
        label: string,
        get: () => string,
        prev: () => void,
        next: () => void,
        y: number,
    ): void {
        const row = makeNode('CustomRow_' + key, panel, 0, y, 1000, 82);
        const g = row.addComponent(Graphics);
        g.fillColor = new Color(24, 17, 32, 240);
        g.strokeColor = new Color(80, 62, 80, 180);
        g.lineWidth = 1;
        g.roundRect(-500, -41, 1000, 82, 16);
        g.fill();
        g.stroke();

        addLabel(row, 'RowLabel', label, 18, Theme.dim, -420, 0, 260, 44);
        const value = addLabel(row, 'RowValue', get(), 25, Theme.cream, -40, 0, 260, 48);
        UiFonts.titleLabel(value);
        this.valueLabels[key] = value;

        this.arrow(row, 155, 0, '←', () => { prev(); this.refresh(); });
        this.arrow(row, 235, 0, '→', () => { next(); this.refresh(); });
    }

    private addSeedRow(panel: Node, y: number): void {
        const row = makeNode('CustomRow_seed', panel, 0, y, 1000, 82);
        const g = row.addComponent(Graphics);
        g.fillColor = new Color(24, 17, 32, 240);
        g.strokeColor = new Color(80, 62, 80, 180);
        g.lineWidth = 1;
        g.roundRect(-500, -41, 1000, 82, 16);
        g.fill();
        g.stroke();
        addLabel(row, 'RowLabel', locale.t('custom.seed'), 18, Theme.dim, -420, 0, 240, 44);

        const input = makeNode('SeedInput', row, -40, 0, 360, 54);
        const ig = input.addComponent(Graphics);
        ig.fillColor = new Color(9, 7, 15, 250);
        ig.strokeColor = new Color(216, 178, 122, 160);
        ig.lineWidth = 1;
        ig.roundRect(-180, -27, 360, 54, 12);
        ig.fill();
        ig.stroke();
        const text = addLabel(input, 'SeedText', '', 22, Theme.cream, 0, 0, 340, 44);
        const placeholder = addLabel(input, 'SeedPlaceholder', '', 17, Theme.dim, 0, 0, 340, 44);
        const edit = input.addComponent(EditBox);
        edit.maxLength = 10;
        edit.inputMode = EditBox.InputMode.NUMERIC;
        edit.textLabel = text;
        edit.placeholderLabel = placeholder;
        edit.placeholder = '输入 10 位种子';
        // EditBox creates its own fallback "label" nodes after addComponent;
        // remove them because we provide the styled labels above.
        for (const child of [...input.children]) {
            if (child.name === 'TEXT_LABEL' || child.name === 'PLACEHOLDER_LABEL') {
                child.destroy();
            }
        }
        this.seedEdit = edit;
        edit.string = String(this.seed);
        edit.node.on(EditBox.EventType.TEXT_CHANGED, (box: EditBox) => {
            const digits = box.string.replace(/[^0-9]/g, '').slice(0, 10);
            if (digits !== box.string) box.string = digits;
            const value = Number(digits);
            if (digits.length > 0 && Number.isFinite(value) && value > 0) {
                this.seed = Math.min(4294967295, value);
            }
        });

        const random = makeNode('SeedRandom', row, 300, 0, 130, 54);
        const rg = random.addComponent(Graphics);
        rg.fillColor = new Color(42, 31, 54, 250);
        rg.strokeColor = new Color(216, 178, 122, 200);
        rg.lineWidth = 1;
        rg.roundRect(-65, -27, 130, 54, 12);
        rg.fill();
        rg.stroke();
        addLabel(random, 'RandomText', locale.t('custom.random'), 16, Theme.amber, 0, 0, 120, 44);
        const press = (event: EventTouch | EventMouse): void => {
            event.propagationStopped = true;
            this.seed = 1000000000 + Math.floor(Math.random() * 3000000000);
            if (this.seedEdit) this.seedEdit.string = String(this.seed);
        };
        random.on(Node.EventType.TOUCH_END, press, this);
        random.on(Node.EventType.MOUSE_UP, press, this);
    }

    private addSongRow(panel: Node, y: number): void {
        const row = makeNode('CustomRow_song', panel, 0, y, 1000, 82);
        const g = row.addComponent(Graphics);
        g.fillColor = new Color(24, 17, 32, 240);
        g.strokeColor = new Color(80, 62, 80, 180);
        g.lineWidth = 1;
        g.roundRect(-500, -41, 1000, 82, 16);
        g.fill();
        g.stroke();
        addLabel(row, 'RowLabel', locale.t('custom.song'), 18, Theme.dim, -420, 0, 250, 44);

        this.songValueLabel = addLabel(row, 'SongValue', this.songLabel(), 20, Theme.cream, -40, 0, 300, 46);
        addLabel(row, 'SongChevron', '▼', 17, Theme.amber, 285, 0, 40, 40);

        // Button handles hit-testing on web and native consistently; raw
        // TOUCH_END on a row with several Label children is unreliable.
        const button = row.addComponent(Button);
        button.transition = Button.Transition.NONE;
        row.on(Button.EventType.CLICK, () => this.openSongDropdown(), this);
    }

    private openSongDropdown(): void {
        if (this.songDropdown) {
            this.closeSongDropdown();
            return;
        }
        const panel = makeNode('SongDropdown', this.root, 0, -10, 620, 390);
        const pg = panel.addComponent(Graphics);
        pg.fillColor = new Color(17, 12, 24, 252);
        pg.strokeColor = new Color(216, 178, 122, 190);
        pg.lineWidth = 1;
        pg.roundRect(-310, -195, 620, 390, 22);
        pg.fill();
        pg.stroke();
        addLabel(panel, 'SongDropdownTitle', locale.t('custom.song'), 26, Theme.cream, 0, 140, 460, 46);
        const close = makeNode('SongDropdownClose', panel, 270, 142, 44, 44);
        const cg = close.addComponent(Graphics);
        cg.fillColor = new Color(42, 31, 54, 250);
        cg.strokeColor = new Color(216, 178, 122, 170);
        cg.lineWidth = 1;
        cg.circle(0, 0, 20); cg.fill(); cg.stroke();
        addLabel(close, 'SongDropdownCloseLabel', '×', 22, Theme.cream, 0, 0, 40, 40);
        const closeButton = close.addComponent(Button);
        closeButton.transition = Button.Transition.NONE;
        close.on(Button.EventType.CLICK, () => this.closeSongDropdown(), this);

        const labels = [
            locale.t('custom.songRandom'),
            locale.t('custom.songEasy'),
            locale.t('custom.songNormal'),
            locale.t('custom.songHard'),
        ];
        labels.forEach((text, i) => {
            const b = makeNode('SongOption_' + i, panel, 0, 78 - i * 62, 520, 52);
            const bg = b.addComponent(Graphics);
            bg.fillColor = new Color(i === this.songIndex ? 54 : 34, 38, 56, 250);
            bg.strokeColor = i === this.songIndex ? Theme.amber : new Color(80, 62, 80, 180);
            bg.lineWidth = i === this.songIndex ? 2 : 1;
            bg.roundRect(-260, -26, 520, 52, 12);
            bg.fill();
            bg.stroke();
            addLabel(b, 'SongOptionLabel', text, 17, i === this.songIndex ? Theme.amber : Theme.cream, 0, 0, 500, 44);
            const optionButton = b.addComponent(Button);
            optionButton.transition = Button.Transition.NONE;
            b.on(Button.EventType.CLICK, () => {
                this.songIndex = i;
                this.refresh();
                this.closeSongDropdown();
            }, this);
        });
        this.songDropdown = panel;
    }

    private closeSongDropdown(): void {
        if (this.songDropdown?.isValid) this.songDropdown.destroy();
        this.songDropdown = null;
    }

    private arrow(parent: Node, x: number, y: number, text: string, action: () => void): Node {
        const n = makeNode('Arrow_' + text + '_' + x, parent, x, y, 64, 52);
        const g = n.addComponent(Graphics);
        g.fillColor = new Color(42, 31, 54, 250);
        g.strokeColor = new Color(216, 178, 122, 200);
        g.lineWidth = 1;
        g.roundRect(-32, -26, 64, 52, 12);
        g.fill();
        g.stroke();
        addLabel(n, 'ArrowText', text, text.length > 2 ? 13 : 24, Theme.cream, 0, 0, 58, 46);
        const press = (event: EventTouch | EventMouse): void => {
            event.propagationStopped = true;
            action();
        };
        n.on(Node.EventType.TOUCH_END, press, this);
        n.on(Node.EventType.MOUSE_UP, press, this);
        return n;
    }

    private songLabel(): string {
        const key = SONGS[this.songIndex];
        if (key === 'random') return locale.t('custom.songRandom');
        return locale.t(`custom.song${key === 'easy' ? 'Easy' : key === 'normal' ? 'Normal' : 'Hard'}`);
    }

    private refresh(): void {
        this.valueLabels.size.string = `${SIZES[this.sizeIndex].cols} × ${SIZES[this.sizeIndex].rows}`;
        this.valueLabels.fragments.string = String(FRAGMENTS[this.fragmentIndex]);
        this.valueLabels.items.string = String(ITEMS[this.itemIndex]);
        if (this.songValueLabel) this.songValueLabel.string = this.songLabel();
    }

    private actions(): void {
        this.actionButton(locale.t('custom.start'), 190, -this.screenH * 0.5 + 78, 300, Theme.amber, () => {
            if (this.started) return;
            this.started = true;
            this.onStart({
                cols: SIZES[this.sizeIndex].cols,
                rows: SIZES[this.sizeIndex].rows,
                fragments: FRAGMENTS[this.fragmentIndex],
                itemCount: ITEMS[this.itemIndex],
                seedMode: 'fixed',
                seed: this.seed,
                song: SONGS[this.songIndex],
            });
        });
        this.actionButton(locale.t('custom.back'), -190, -this.screenH * 0.5 + 78, 300, Theme.dim, () => this.onBack());
        addLabel(this.root, 'CustomHint', locale.t('custom.hint'), 14, Theme.dim, 0, -this.screenH * 0.5 + 142, 700, 32);
    }

    private actionButton(text: string, x: number, y: number, w: number, color: Color, action: () => void): void {
        const n = makeNode('CustomAction', this.root, x, y, w, 58);
        const g = n.addComponent(Graphics);
        g.fillColor = new Color(42, 31, 54, 250);
        g.strokeColor = color;
        g.lineWidth = 2;
        g.roundRect(-w / 2, -29, w, 58, 16);
        g.fill();
        g.stroke();
        addLabel(n, 'CustomActionLabel', text, 21, Theme.cream, 0, 0, w - 14, 52);
        const press = (event: EventTouch | EventMouse): void => {
            event.propagationStopped = true;
            action();
        };
        n.on(Node.EventType.TOUCH_END, press, this);
        n.on(Node.EventType.MOUSE_UP, press, this);
    }

    dispose(): void {
        this.closeSongDropdown();
        if (this.root?.isValid) this.root.destroy();
    }
}
