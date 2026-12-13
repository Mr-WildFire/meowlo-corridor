import {
    _decorator,
    Camera,
    Component,
    Node,
    profiler,
    ResolutionPolicy,
    SpriteFrame,
    tween,
    Tween,
    Vec3,
    view,
} from 'cc';
import { AudioDirector } from '../core/AudioDirector';
import { locale, Language } from '../core/Locale';
import { ProgressStore } from '../core/ProgressStore';
import { nowSeed, Rng } from '../core/Rng';
import { SfxDirector } from '../core/SfxDirector';
import { VibrationService } from '../core/VibrationService';
import { ToneSynth } from '../core/ToneSynth';
import { Dir, generateMaze, GridPos, samePos } from './MazeGenerator';
import { MazeModel } from './MazeModel';
import { DemoState, FragmentView, ItemType, ItemView } from './DemoTypes';
import { MazeRenderer } from './MazeRenderer';
import { PlayerController } from './PlayerController';
import { HudView } from './HudView';
import { ItemContext, ItemSystem } from './ItemSystem';
import { ArtAssets, loadArtAssets } from './ArtAssets';
import { CatView } from './CatView';
import { FinaleView } from './FinaleView';
import { FogView } from './FogView';
import { GuideView } from './GuideView';
import { InputRouter } from './InputRouter';
import { Difficulty, LEVELS, LevelConfig, MusicDifficulty, TUTORIAL_LEVEL } from './LevelConfig';
import { TutorialIntroView } from './TutorialIntroView';
import { MenuView } from './MenuView';
import { CustomMenuView, CustomOptions } from './CustomMenuView';
import { UiFonts } from './UiFonts';
import { SettingsView } from './SettingsView';
import { makeNode, posKey } from './UiKit';

const { ccclass } = _decorator;

@ccclass('DemoGame')
export class DemoGame extends Component {
    private state: DemoState = 'menu';
    private finale = false;
    private ending = false;

    private seed = 0;
    private rng!: Rng;
    /** Randomised stem order for this run: vocals/drums/bass/other indices. */
    private trackOrder: number[] = [0, 1, 2, 3];
    private model!: MazeModel;
    private renderer!: MazeRenderer;
    private player!: PlayerController;
    private catView: CatView | null = null;
    private art: ArtAssets | null = null;
    private hud!: HudView;
    private fog!: FogView;
    private guide!: GuideView;
    private inputRouter!: InputRouter;
    private readonly itemSystem = new ItemSystem();
    private itemContext!: ItemContext;
    private difficulty: Difficulty = 'normal';
    private level: LevelConfig = LEVELS.normal;
    private songKey: MusicDifficulty = 'normal';
    private seedOverride: number | null = null;
    private menu: MenuView | null = null;
    private customMenu: CustomMenuView | null = null;
    private tutorialIntro: TutorialIntroView | null = null;
    private tutorialMode = false;
    private tutorialGoalShown = false;
    private tutorialFragmentShown = false;

    private screenW = 1080;
    private screenH = 1920;
    private lastPauseToggleAt = 0;
    private lastPauseActionAt = 0;
    private ignoreTapUntil = 0;
    private safeTop = 0;
    private safeBottom = 0;
    private safeLeft = 0;
    private safeRight = 0;
    private demoRoot: Node | null = null;

    private exitPos: GridPos | null = null;
    private fragments: FragmentView[] = [];
    private items: ItemView[] = [];

    private collected = 0;
    private timeLeft = 0;
    private elapsed = 0;
    private timerStopped = false;
    private warned60 = false;
    private warned30 = false;
    private readonly seenItems = new Set<ItemType>();

    private firefly = 0;
    private wine = 0;
    private catStrip = 0;
    private yarn = 0;
    private butterflySteps = 0;
    private visitedTrail: GridPos[] = [];

    private hudAcc = 0;
    private readonly tone = new ToneSynth();
    private readonly music = new AudioDirector();
    private readonly progress = new ProgressStore();
    private readonly vibration = new VibrationService();
    private sfx: SfxDirector | null = null;
    private language: Language = 'zh';
    private muted = false;
    private volume = 0.7;
    private settings: SettingsView | null = null;
    private settingsWasPlaying = false;
    private finaleView: FinaleView | null = null;
    private menuBuildToken = 0;
    private customMenuToken = 0;

    onLoad(): void {
        // Fixed landscape stage. The world camera follows the cat; UI is fixed.
        view.setDesignResolutionSize(1920, 1080, ResolutionPolicy.SHOW_ALL);
        try {
            profiler.hideStats();
        } catch (e) {
            // profiler is optional in release builds.
        }

        this.screenW = 1920;
        this.screenH = 1080;
        this.safeTop = 0;
        this.safeBottom = 0;
        this.safeLeft = 0;
        this.safeRight = 0;
        const canvasUT = this.node.getComponent('cc.UITransform') as any;
        if (canvasUT) canvasUT.setContentSize(this.screenW, this.screenH);
        this.node.setPosition(this.screenW * 0.5, this.screenH * 0.5, 0);

        const cameraNode = this.node.getChildByName('Camera');
        const camera = cameraNode?.getComponent(Camera);
        if (cameraNode && camera) {
            camera.orthoHeight = this.screenH * 0.5;
            cameraNode.setWorldPosition(this.screenW * 0.5, this.screenH * 0.5, 1000);
        }

        this.inputRouter = new InputRouter({
            onDirection: (dir) => this.handleDirection(dir),
            onPause: () => this.togglePause(),
            onMute: () => this.toggleMute(),
            onSettings: () => this.openSettings(),
            onRestart: () => this.restart(),
            onMenu: () => this.togglePause(),
            onDifficulty: (difficulty) => this.startLevel(difficulty),
            onDebugCollect: () => this.debugCollectAll(),
            onDebugTime: () => this.debugSubtractTime(),
            onTap: (x, y) => this.handleTapAt(x, y),
        });
    }

    async start(): Promise<void> {
        try {
            this.art = await loadArtAssets();
        } catch (e) {
            console.warn('[DemoGame] art load failed, using Graphics placeholders', e);
            this.art = null;
        }

        try {
            await this.music.load(this.node);
        } catch (e) {
            console.warn('[DemoGame] audio load failed, using procedural fallback', e);
        }
        this.muted = this.progress.muted;
        this.volume = this.progress.volume;
        this.language = this.progress.language;
        locale.setLanguage(this.language);
        this.vibration.setEnabled(this.progress.vibration);
        await UiFonts.load();
        this.sfx = new SfxDirector(this.node);
        this.sfx.setMuted(this.muted);
        this.sfx.setVolume(this.volume);
        void this.sfx.load();

        this.music.setMuted(this.muted);
        this.music.setVolume(this.volume);
        this.tone.setMuted(this.muted);
        this.tone.setVolume(this.volume);
        if (!this.progress.tutorialDone) {
            this.openTutorialIntro();
        } else {
            this.openMenu();
        }
    }

    private openTutorialIntro(): void {
        if (this.settings) {
            this.settings.dispose();
            this.settings = null;
        }
        this.hud?.dispose();
        if (this.menu) {
            this.menu.dispose();
            this.menu = null;
        }
        this.tutorialIntro?.dispose();
        this.music.stop();
        this.state = 'menu';
        this.tutorialMode = false;
        this.tutorialIntro = new TutorialIntroView(
            this.node,
            this.screenW,
            this.screenH,
            () => {
                this.tutorialIntro?.dispose();
                this.tutorialIntro = null;
                this.startTutorial();
            },
        );
    }

    private openTutorialFromSettings(): void {
        if (this.settings) {
            this.settings.dispose();
            this.settings = null;
        }
        this.openTutorialIntro();
    }

    private startTutorial(): void {
        this.ignoreTapUntil = Date.now() + 600;
        this.sfx?.click();
        this.tutorialMode = true;
        this.tutorialGoalShown = false;
        this.tutorialFragmentShown = false;
        this.difficulty = 'easy';
        this.level = TUTORIAL_LEVEL;
        this.tutorialIntro?.dispose();
        this.tutorialIntro = null;
        this.settings?.dispose();
        this.settings = null;
        this.hud?.dispose();
        if (this.menu) {
            this.menu.dispose();
            this.menu = null;
        }
        this.state = 'playing';
        this.build();
        this.hud.showSwipeGuide();
    }

    private openMenu(): void {
        if (this.state === 'finale') return;
        this.ignoreTapUntil = Date.now() + 400;
        if (this.settings) {
            this.settings.dispose();
            this.settings = null;
        }
        this.tutorialIntro?.dispose();
        this.tutorialIntro = null;
        this.customMenuToken++;
        this.customMenu?.dispose();
        this.customMenu = null;
        this.tutorialMode = false;
        this.state = 'menu';
        this.finale = false;
        this.ending = false;
        this.unscheduleAllCallbacks();
        Tween.stopAll();
        this.music.stop();
        this.hud?.dispose();
        if (this.demoRoot) this.demoRoot.active = false;
        if (this.menu) this.menu.dispose();
        this.menu = null;
        // Do not create the menu synchronously inside the pause/back button's
        // mouse-up event: the newly created difficulty card can sit under the
        // same pointer and immediately restart the level ("refresh").
        const token = ++this.menuBuildToken;
        this.scheduleOnce(() => {
            if (token !== this.menuBuildToken || this.state !== 'menu') return;
            this.menu = new MenuView(
                this.node,
                this.screenW,
                this.screenH,
                this.progress.allBest(),
                (difficulty) => this.startLevel(difficulty),
                () => this.openCustomMenu(),
                () => this.openSettings(),
            );
        }, 0.12);
    }

    private startLevel(difficulty: Difficulty): void {
        this.sfx?.click();
        this.difficulty = difficulty;
        this.level = LEVELS[difficulty];
        this.songKey = difficulty === 'custom' ? 'normal' : difficulty;
        this.seedOverride = null;
        if (this.menu) {
            this.menu.dispose();
            this.menu = null;
        }
        this.build();
    }

    private openCustomMenu(): void {
        this.sfx?.click();
        if (this.menu) {
            this.menu.dispose();
            this.menu = null;
        }
        this.customMenu?.dispose();
        this.customMenu = null;
        // Delay the custom panel past the original card mouse-up. Creating it
        // immediately would let that same click hit the song row and open the
        // dropdown as soon as the screen appears.
        const token = ++this.customMenuToken;
        this.scheduleOnce(() => {
            if (token !== this.customMenuToken || this.state !== 'menu' || this.menu) return;
            this.customMenu = new CustomMenuView(
                this.node,
                this.screenW,
                this.screenH,
                (options) => this.startCustomLevel(options),
                () => this.openMenu(),
            );
        }, 0.14);
    }

    private startCustomLevel(options: CustomOptions): void {
        this.sfx?.click();
        this.difficulty = 'custom';
        const cols = Math.max(7, Math.min(31, options.cols));
        const rows = Math.max(7, Math.min(31, options.rows));
        const fragments = Math.max(3, Math.min(6, options.fragments));
        const types: Array<keyof LevelConfig['itemCounts']> = [
            'butterfly', 'firefly', 'wine', 'catStrip', 'sewer', 'fish', 'yarn', 'feather',
        ];
        const itemCounts: LevelConfig['itemCounts'] = {};
        for (let i = 0; i < options.itemCount; i++) {
            const key = types[i % types.length];
            itemCounts[key] = (itemCounts[key] ?? 0) + 1;
        }
        const timeLimit = Math.max(180, Math.min(1500, Math.round(cols * rows * 1.65 + fragments * 40)));
        this.level = {
            id: 'custom',
            label: '自定义',
            subtitle: '自己决定回廊的样子',
            cols,
            rows,
            fragments,
            timeLimit,
            braid: 0.04,
            exitMin: Math.max(3, Math.floor(Math.min(cols, rows) * 0.35)),
            exitMax: Math.max(4, Math.floor(Math.min(cols, rows) * 0.6)),
            itemCounts,
        };
        this.seedOverride = options.seedMode === 'fixed'
            ? options.seed
            : 1000000000 + Math.floor(Math.random() * 3000000000);
        this.songKey = options.song === 'random'
            ? (['easy', 'normal', 'hard'] as MusicDifficulty[])[Math.floor(Math.random() * 3)]
            : options.song;
        this.customMenu?.dispose();
        this.customMenu = null;
        this.build();
    }

    onDestroy(): void {
        this.inputRouter?.dispose();
        this.settings?.dispose();
        this.settings = null;
        this.finaleView?.dispose();
        this.finaleView = null;
        this.tutorialIntro?.dispose();
        this.tutorialIntro = null;
        this.customMenu?.dispose();
        this.customMenu = null;
        this.fog?.dispose();
        this.guide?.dispose();
        if (this.menu) this.menu.dispose();
        this.music.dispose();
        this.tone.dispose();
        Tween.stopAll();
    }

    update(dt: number): void {
        if (this.state !== 'playing' || this.finale || !this.hud) return;

        this.catView?.update(dt);
        this.followCamera();
        this.elapsed += dt;
        if (!this.timerStopped) {
            this.timeLeft = Math.max(0, this.timeLeft - dt);
            if (this.timeLeft <= 0) {
                this.timeout();
                return;
            }
            if (!this.warned60 && this.timeLeft <= 60) {
                this.warned60 = true;
                if (this.timeLeft > 30) this.hud.toast(locale.t('game.warn60'), 2.2);
            }
            if (!this.warned30 && this.timeLeft <= 30) {
                this.warned30 = true;
                this.hud.toast(locale.t('game.warn30'), 2.4);
            }
        }

        const hadFirefly = this.firefly > 0;
        const hadYarn = this.yarn > 0;

        this.firefly = Math.max(0, this.firefly - dt);
        this.wine = Math.max(0, this.wine - dt);
        this.catStrip = Math.max(0, this.catStrip - dt);
        this.yarn = Math.max(0, this.yarn - dt);

        if (hadFirefly && this.firefly <= 0) this.refreshFog();
        if (hadYarn && this.yarn <= 0) {
            this.visitedTrail = [];
            this.refreshGuide();
        }

        this.hudAcc += dt;
        if (this.hudAcc >= 0.1) {
            this.hudAcc = 0;
            this.refreshHud();
        }
    }

    // ---------------------------------------------------------------------
    // Build
    // ---------------------------------------------------------------------

    private build(): void {
        if (this.settings) {
            this.settings.dispose();
            this.settings = null;
        }
        if (this.finaleView) {
            this.finaleView.dispose();
            this.finaleView = null;
        }
        this.unscheduleAllCallbacks();
        Tween.stopAll();
        this.music.stop();
        if (this.hud) this.hud.dispose();

        if (this.demoRoot) {
            this.demoRoot.destroy();
            this.demoRoot = null;
        }

        this.screenW = 1920;
        this.screenH = 1080;
        this.seed = this.seedOverride ?? nowSeed();
        this.rng = new Rng(this.seed);
        // Separate RNG stream so random stem order cannot change maze layout.
        const trackRng = new Rng((this.seed ^ 0x9e3779b9) >>> 0);
        const order = trackRng.shuffle([0, 1, 2, 3]);
        // Never repeat the previous run's first stem. This keeps consecutive
        // playtests visibly varied while preserving random order within a run.
        if (order[0] === this.progress.lastFirstTrack) {
            const swap = 1 + trackRng.int(3);
            const tmp = order[0];
            order[0] = order[swap];
            order[swap] = tmp;
        }
        this.trackOrder = order;
        this.progress.setLastFirstTrack(order[0]);
        this.model = new MazeModel(
            generateMaze(this.level.cols, this.level.rows, this.seed, this.level.braid),
        );

        this.state = 'playing';
        this.finale = false;
        this.ending = false;
        this.collected = 0;
        this.timeLeft = this.level.timeLimit;
        this.elapsed = 0;
        this.timerStopped = false;
        this.warned60 = false;
        this.warned30 = false;
        this.firefly = 0;
        this.wine = 0;
        this.catStrip = 0;
        this.yarn = 0;
        this.butterflySteps = 0;
        this.visitedTrail = [];
        this.exitPos = null;
        this.fragments = [];
        this.items = [];

        this.demoRoot = makeNode('DemoRoot', this.node, 0, 0, this.screenW, this.screenH);
        this.catView = null;
        this.renderer = new MazeRenderer();
        this.renderer.build(this.demoRoot, this.model, this.screenW, this.screenH, this.art);

        const occupied = new Set<string>();
        this.placeFragments(occupied);
        this.items = this.itemSystem.place(
            this.model,
            this.rng,
            occupied,
            this.level.itemCounts,
            (type, pos) => this.renderer.createItemNode(type, pos),
        );

        const playerNode = this.renderer.createPlayerNode();
        this.player = new PlayerController(
            playerNode,
            this.model,
            (p) => this.renderer.cellToLocal(p),
            (p) => this.onArrive(p),
            () => this.tone.click(),
        );
        this.catView = this.art?.cat ? new CatView(playerNode, this.art.cat) : null;
        this.itemContext = this.makeItemContext();

        this.createFogAndGuide();
        this.hud = new HudView(
            this.node,
            this.screenW,
            this.screenH,
            {
                onMenu: () => this.togglePause(),
                onResume: () => this.togglePause(),
                onSettings: () => this.openSettings(),
                onMute: () => this.toggleMute(),
                onRestart: () => this.restart(),
                onBackToMenu: () => this.openMenu(),
                onDifficulty: (difficulty) => this.startLevel(difficulty),
            },
            (cb, delay) => this.scheduleOnce(cb, delay),
        );
        this.hud.setMuted(this.muted);
        this.followCamera();

        this.refreshFog();
        this.refreshGuide();
        this.refreshHud();
        this.hud.toast(locale.t('game.fragmentHint', { n: this.level.fragments }), 3.2);
        void this.music.loadSong(this.songKey);
    }

    private placeFragments(occupied: Set<string>): void {
        const start = this.model.data.start;
        const count = this.level.fragments;
        const cols = this.model.data.cols;
        const rows = this.model.data.rows;
        // Easy 4, normal 6, hard 8 cells. Fragments should not all sit in one corner.
        const minSep = Math.max(4, Math.floor((cols + rows) / 5));
        const picks: GridPos[] = [];
        const pool: GridPos[] = [];
        const poolKeys = new Set<string>();

        const addPool = (p: GridPos): void => {
            if (samePos(p, start)) return;
            const key = posKey(p);
            if (poolKeys.has(key)) return;
            poolKeys.add(key);
            pool.push(p);
        };

        const dead = this.model.deadEnds().filter((p) => !samePos(p, start));
        this.rng.shuffle(dead);
        dead.forEach(addPool);

        // Add candidate cells beyond dead ends so 0% braid / small mazes still work.
        let guard = 0;
        while (pool.length < Math.max(count * 6, 24) && guard++ < 4000) {
            const p = this.model.randomCell(
                this.rng,
                (q) => !samePos(q, start) && this.model.distance(start, q) >= Math.max(3, minSep - 2),
            );
            if (!p) break;
            addPool(p);
        }

        const sectorOf = (p: GridPos): number =>
            (p.x < cols * 0.5 ? 0 : 1) + (p.y < rows * 0.5 ? 0 : 2);
        const usedSectors = new Set<number>();

        while (picks.length < count) {
            let chosen: GridPos | null = null;
            for (const relax of [1, 0.8, 0.6, 0]) {
                chosen = this.pickSpreadFragment(pool, picks, usedSectors, sectorOf, minSep, relax);
                if (chosen) break;
            }
            if (!chosen) break;
            picks.push(chosen);
            usedSectors.add(sectorOf(chosen));
        }

        // Last resort: random cells with as much separation as the maze allows.
        while (picks.length < count) {
            let p = this.model.randomCell(
                this.rng,
                (q) =>
                    !samePos(q, start) &&
                    !occupied.has(posKey(q)) &&
                    picks.every((r) => this.model.distance(q, r) >= Math.max(3, Math.floor(minSep * 0.6))),
            );
            if (!p) {
                p = this.model.randomCell(
                    this.rng,
                    (q) => !samePos(q, start) && !occupied.has(posKey(q)),
                );
            }
            if (!p) break;
            picks.push(p);
        }

        this.fragments = [];
        for (const pos of picks) {
            occupied.add(posKey(pos));
            this.fragments.push({
                pos,
                node: this.renderer.createFragmentNode(pos),
                collected: false,
            });
        }
    }

    private pickSpreadFragment(
        pool: GridPos[],
        picks: GridPos[],
        usedSectors: Set<number>,
        sectorOf: (p: GridPos) => number,
        minSep: number,
        relax: number,
    ): GridPos | null {
        const start = this.model.data.start;
        let best: GridPos | null = null;
        let bestScore = Number.NEGATIVE_INFINITY;

        for (const p of pool) {
            if (picks.some((q) => samePos(p, q))) continue;
            const ds = this.model.distance(start, p);
            if (ds < Math.max(2, minSep - 2)) continue;

            let dMin = Number.POSITIVE_INFINITY;
            for (const q of picks) dMin = Math.min(dMin, this.model.distance(p, q));
            if (picks.length > 0 && dMin < minSep * relax) continue;
            if (picks.length > 0 && relax === 0 && dMin < 2) continue;

            const newSector = !usedSectors.has(sectorOf(p));
            const distanceScore = picks.length === 0 ? ds : dMin;
            const score = (newSector ? 1000 : 0) + distanceScore + ds * 0.05;
            if (score > bestScore) {
                bestScore = score;
                best = p;
            }
        }
        return best;
    }

    private createFogAndGuide(): void {
        const trailGfx = this.renderer.addOverlayGraphics('YarnTrail');
        const fogGfx = this.renderer.addOverlayGraphics('Fog');
        const guideGfx = this.renderer.addOverlayGraphics('Guide');
        this.fog = new FogView(fogGfx, this.model, this.renderer.cell, this.renderer.boardW, this.renderer.boardH);
        this.guide = new GuideView(trailGfx, guideGfx, this.model);
        this.fog.loadEffect();
    }

    // ---------------------------------------------------------------------
    // Movement / interaction
    // ---------------------------------------------------------------------

    private async tryMove(dir: Dir): Promise<void> {
        if (this.state !== 'playing' || this.finale || this.player.moving) return;
        this.hud.hideSwipeGuide();
        if (this.tutorialMode && !this.tutorialGoalShown) {
            this.tutorialGoalShown = true;
            this.hud.showCoach(locale.t('tutorial.goalTitle'), locale.t('tutorial.goalBody'));
        }
        const actual: Dir = this.wine > 0 ? (((dir + 2) % 4) as Dir) : dir;
        this.catView?.setDirection(actual);
        this.catView?.setMoving(true);
        await this.player.move(actual, this.catStrip > 0 ? 2 : 1);
        this.catView?.setMoving(false);
        this.followCamera();
    }

    private followCamera(): void {
        if (!this.demoRoot || !this.renderer || !this.player) return;
        // Use the tweening node position, not the logical grid cell. The grid
        // only changes at the end of a move, which made the camera snap one
        // cell at a time instead of following smoothly.
        const local = this.player.node.position;
        const worldX = this.renderer.boardX + local.x;
        const worldY = this.renderer.boardY + local.y;
        // Center the cat in every move. Do not clamp to the board bounds:
        // at the entrance/corners the camera must still visibly follow.
        this.demoRoot.setPosition(-worldX, -worldY, 0);
    }

    private onArrive(next: GridPos): boolean {
        if (this.yarn > 0) {
            this.visitedTrail.push(next);
            if (this.visitedTrail.length > 60) this.visitedTrail.shift();
        }
        if (this.butterflySteps > 0) this.butterflySteps--;

        this.refreshFog();
        this.refreshGuide();
        this.refreshHud();
        return this.processCell();
    }

    private processCell(): boolean {
        for (const f of this.fragments) {
            if (!f.collected && samePos(f.pos, this.player.position)) {
                this.collectFragment(f);
                return true;
            }
        }

        for (const item of this.items) {
            if (!item.used && samePos(item.pos, this.player.position)) {
                this.itemSystem.use(item, this.itemContext);
                return true;
            }
        }

        if (this.exitPos && samePos(this.exitPos, this.player.position)) {
            this.win();
            return true;
        }
        return false;
    }

    private collectFragment(f: FragmentView): void {
        f.collected = true;
        f.node.active = false;
        this.collected++;
        this.tone.pickup(this.collected - 1);
        this.sfx?.pickup();
        this.vibration.pickup();
        this.refreshHud();

        const finalShard = this.collected >= this.level.fragments;
        if (finalShard) {
            // CD is complete: no tutorial/coach card may linger into the finale.
            this.hud.hideTutorials();
            this.hud.toast(locale.t('fragment.final'), 1.1);
            this.finale = true;
            this.timerStopped = true;
            this.music.silence();
            // Let the "终于收集完了" toast be readable before the CD cinematic.
            this.scheduleOnce(() => {
                if (this.state !== 'playing') return;
                this.finale = false;
                this.startFinale();
            }, 0.9);
            // 2.5s of silence after the last shard, then the original chorus.
            this.scheduleOnce(() => {
                if (this.state !== 'finale') return;
                this.music.climax();
            }, 2.5);
        } else {
            const stems = ['vocals', 'drums', 'bass', 'other'];
            const track = this.trackOrder[this.collected - 1] ?? 3;
            this.music.unlockTrack(track);
            this.hud.toast(locale.t('fragment.' + stems[track]), 2.2);
            if (this.tutorialMode && !this.tutorialFragmentShown) {
                this.tutorialFragmentShown = true;
                this.hud.showCoach(locale.t('tutorial.fragmentTitle'), locale.t('tutorial.fragmentBody'));
            }
        }
    }

    private startFinale(): void {
        if (this.finale || this.state !== 'playing') return;
        this.finale = true;
        this.timerStopped = true;
        this.state = 'finale';

        const shardPositions = this.fragments
            .filter((f) => f.collected)
            .map((f) => {
                const p = f.node.worldPosition;
                return new Vec3(p.x - this.screenW * 0.5, p.y - this.screenH * 0.5, 0);
            });

        this.finaleView = new FinaleView(
            this.node,
            this.screenW,
            this.screenH,
            this.art?.cd ?? null,
            () => {
                if (this.state !== 'finale') return;
                // The chorus started as soon as the last shard was collected.
            },
            () => {
                if (this.state !== 'finale') return;
                this.clearTemporaryEffects();
                this.spawnExit();
                this.refreshHud();
            },
            () => {
                if (this.state !== 'finale') return;
                this.finaleView = null;
                this.state = 'playing';
                this.finale = false;
                this.hud.toast(locale.t('game.finaleDone'), 3.0);
                this.refreshHud();
            },
        );
        this.finaleView.play(shardPositions, this.level.fragments);
    }

    private spawnExit(): void {
        const dist = this.model.bfs(this.player.position);
        const candidates: GridPos[] = [];

        const collect = (min: number, max: number): void => {
            for (const cell of this.model.data.cells) {
                const d = dist.get(cell.y * this.model.data.cols + cell.x);
                if (d === undefined || d < min || d > max) continue;
                const p = { x: cell.x, y: cell.y };
                if (!this.isBlockedForExit(p)) candidates.push(p);
            }
        };

        collect(this.level.exitMin, this.level.exitMax);
        if (candidates.length === 0) {
            collect(this.level.exitMax + 1, this.level.exitMax + 4);
        }
        if (candidates.length === 0) {
            collect(1, Number.MAX_SAFE_INTEGER);
        }

        const pos = candidates.length > 0 ? this.rng.pick(candidates) : null;
        if (!pos) {
            this.hud.toast(locale.t('game.exitNoPos'), 3);
            return;
        }

        this.exitPos = pos;
        this.renderer.showExit(pos);
        this.refreshGuide();
    }

    private isBlockedForExit(p: GridPos): boolean {
        if (samePos(p, this.player.position)) return true;
        for (const f of this.fragments) {
            if (!f.collected && samePos(f.pos, p)) return true;
        }
        for (const item of this.items) {
            if (!item.used && samePos(item.pos, p)) return true;
        }
        return false;
    }

    private teleport(): void {
        const target = this.model.randomCell(
            this.rng,
            (p) =>
                !samePos(p, this.player.position) &&
                this.model.distance(this.player.position, p) >= 5 &&
                !this.isBlockedForExit(p),
        );
        if (!target) {
            this.hud.toast(locale.t('game.sewerBlocked'), 2);
            return;
        }

        this.player.teleport(target);
        this.followCamera();
        this.visitedTrail = [];
        this.refreshFog();
        this.refreshGuide();
        this.refreshHud();
        this.hud.toast(locale.t('game.sewerTeleport'), 2.2);
    }

    // ---------------------------------------------------------------------
    // Effects
    // ---------------------------------------------------------------------

    private makeItemContext(): ItemContext {
        const self = this;
        return {
            get playerPos(): GridPos {
                return self.player.position;
            },
            isTimerStopped: () => self.timerStopped,
            addTime: (seconds) => self.addTime(seconds),
            setFirefly: (seconds) => {
                self.firefly = seconds;
                self.refreshFog();
            },
            setWine: (seconds) => {
                self.wine = seconds;
            },
            setCatStrip: (seconds) => {
                self.catStrip = seconds;
            },
            setButterfly: (steps) => {
                self.butterflySteps = steps;
                self.refreshGuide();
            },
            setYarn: (seconds) => {
                self.yarn = seconds;
                self.visitedTrail = [{ ...self.player.position }];
                self.refreshGuide();
            },
            teleport: () => self.teleport(),
            toast: (text) => self.hud.toast(text, 2.2),
            showTutorial: (type, text) => {
                if (self.seenItems.has(type)) {
                    self.hud.toast(text, 2.2);
                    return;
                }
                self.seenItems.add(type);
                if (self.tutorialMode) {
                    // One coach slot: the new item tutorial replaces the goal/
                    // fragment card instead of queueing behind it. The first
                    // item teaches the general item system, not just one item.
                    self.hud.showCoach(
                        locale.t('tutorial.itemTitle'),
                        locale.t('tutorial.itemBody'),
                        4.5,
                    );
                } else {
                    self.hud.showTutorial(type, text);
                }
            },
            refreshAll: () => {
                self.refreshFog();
                self.refreshGuide();
                self.refreshHud();
            },
        };
    }

    private addTime(seconds: number): void {
        if (this.timerStopped) return;
        this.timeLeft = Math.max(0, Math.min(this.level.timeLimit + 20, this.timeLeft + seconds));
        if (this.timeLeft <= 0) this.timeout();
    }

    private clearTemporaryEffects(): void {
        this.firefly = 0;
        this.wine = 0;
        this.catStrip = 0;
        this.yarn = 0;
        this.butterflySteps = 0;
        this.visitedTrail = [];
        this.refreshFog();
        this.refreshGuide();
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    private refreshFog(): void {
        this.fog.setTarget(this.player.position, this.firefly > 0 ? 4 : 2);
    }

    private refreshGuide(): void {
        this.guide.render({
            player: this.player.position,
            exit: this.exitPos,
            fragments: this.fragments,
            yarnActive: this.yarn > 0,
            butterflyActive: this.butterflySteps > 0,
            visitedTrail: this.visitedTrail,
            cellToLocal: (p) => this.renderer.cellToLocal(p),
            boardH: this.renderer.boardH,
            cell: this.renderer.cell,
        });
    }

    private refreshHud(): void {
        if (!this.hud) return;

        const effects: string[] = [];
        if (this.firefly > 0) effects.push(locale.t('hud.firefly', { n: this.firefly.toFixed(0) }));
        if (this.wine > 0) effects.push(locale.t('hud.wine', { n: this.wine.toFixed(0) }));
        if (this.catStrip > 0) effects.push(locale.t('hud.catStrip', { n: this.catStrip.toFixed(0) }));
        if (this.yarn > 0) effects.push(locale.t('hud.yarn', { n: this.yarn.toFixed(0) }));
        if (this.butterflySteps > 0) effects.push(locale.t('hud.butterfly', { n: this.butterflySteps }));

        this.hud.setStats({
            collected: this.collected,
            total: this.level.fragments,
            exitOpen: !!this.exitPos,
            timeLeft: this.timeLeft,
            elapsed: this.elapsed,
            steps: this.player.steps,
            effects: effects.length > 0 ? effects.join('　') : locale.t('hud.none'),
            timerStopped: this.timerStopped,
            seed: this.seed,
            cols: this.level.cols,
            rows: this.level.rows,
            levelLabel: this.tutorialMode ? locale.t('tutorial.label') : locale.difficultyName(this.level.id),
            timeLimit: this.level.timeLimit,
        });
    }

    // ---------------------------------------------------------------------
    // End states
    // ---------------------------------------------------------------------

    private timeout(): void {
        if (this.state === 'won' || this.state === 'timeout') return;
        this.state = 'timeout';
        this.finale = false;
        this.ending = true;
        this.timerStopped = true;
        this.music.stop();
        this.tone.timeout();
        this.sfx?.timeout();
        this.vibration.timeout();
        this.refreshHud();
        this.hud.toast(locale.t('game.ownerDoor'), 1.2);

        // Placeholder timeout beat: the cat is lifted up, then the result card appears.
        tween(this.player.node)
            .by(1.4, { position: new Vec3(0, 160, 0) }, { easing: 'sineIn' })
            .start();

        this.scheduleOnce(() => {
            if (this.state !== 'timeout') return;
            this.ending = false;
            this.hud.showOverlay(
                locale.t('game.timeoutTitle'),
                locale.t('game.timeoutBody', {
                    n: this.collected,
                    total: this.level.fragments,
                    time: this.timeText(this.elapsed),
                }),
                locale.t('game.timeoutHint'),
                this.pickEndingArt(false),
            );
        }, 1.5);
    }

    /** Random success/fail illustration; old owner art is the fallback. */
    private pickEndingArt(success: boolean): SpriteFrame | null {
        const list = success ? this.art?.success : this.art?.fail;
        if (list && list.length > 0) {
            return list[Math.floor(Math.random() * list.length)];
        }
        return success
            ? this.art?.owner ?? null
            : this.art?.ownerTimeout ?? this.art?.owner ?? null;
    }

    private win(): void {
        if (this.state === 'won' || this.state === 'timeout') return;
        this.state = 'won';
        this.finale = false;
        this.music.stop();
        this.tone.climax();
        this.sfx?.win();

        if (this.tutorialMode) {
            this.progress.setTutorialDone(true);
            this.hud.showOverlay(
                locale.t('tutorial.completeTitle'),
                locale.t('tutorial.completeBody'),
                '',
                this.pickEndingArt(true),
                0,
            );
            return;
        }

        const ratio = this.timeLeft / this.level.timeLimit;
        const stars = ratio >= 0.4 ? 3 : ratio >= 0.15 ? 2 : 1;
        const newBest = this.level.id === 'custom'
            ? false
            : this.progress.submitWin(this.level.id, stars, this.elapsed);

        this.hud.showOverlay(
            locale.t('game.winTitle'),
            locale.t('game.winBody', {
                n: this.collected,
                total: this.level.fragments,
                steps: this.player.steps,
                time: this.timeText(this.elapsed),
                best: newBest ? locale.t('game.newRecord') : '',
            }),
            locale.t('game.winHint'),
            this.pickEndingArt(true) ?? this.art?.cd ?? null,
            stars,
        );
    }

    private toggleMute(): boolean {
        this.muted = !this.muted;
        this.progress.setMuted(this.muted);
        this.music.setMuted(this.muted);
        this.tone.setMuted(this.muted);
        this.sfx?.setMuted(this.muted);
        this.hud?.setMuted(this.muted);
        this.settings?.setMuted(this.muted);
        if (this.hud && this.state === 'playing') {
            this.hud.toast(this.muted ? locale.t('game.muted') : locale.t('game.unmuted'), 1.4);
        }
        return this.muted;
    }

    private setVolume(volume: number): void {
        this.volume = Math.max(0, Math.min(1, volume));
        this.progress.setVolume(this.volume);
        this.music.setVolume(this.volume);
        this.tone.setVolume(this.volume);
        this.sfx?.setVolume(this.volume);
    }

    private openSettings(): void {
        if (this.settings) return;
        if (this.state === 'finale' || this.ending) return;
        // Finale is a short cinematic; settings/pause are intentionally ignored.
        this.settingsWasPlaying = this.state === 'playing';
        if (this.settingsWasPlaying) {
            this.state = 'paused';
            this.music.pause();
        }
        this.settings = new SettingsView(
            this.node,
            this.screenW,
            this.screenH,
            this.volume,
            this.muted,
            this.progress.vibration,
            (v) => this.setVolume(v),
            () => this.toggleMute(),
            () => this.toggleLanguage(),
            () => this.toggleVibration(),
            () => this.progress.resetRecords(),
            () => this.openTutorialFromSettings(),
            () => this.openMenu(),
        );
    }

    private closeSettings(): void {
        if (!this.settings) return;
        this.ignoreTapUntil = Date.now() + 400;
        const fromMenu = this.state === 'menu';
        this.settings.dispose();
        this.settings = null;
        if (this.settingsWasPlaying && this.state === 'paused') {
            this.state = 'playing';
            this.music.resume();
        } else if (fromMenu && this.menu) {
            // Rebuild so best records / mute labels reflect changes made here.
            this.menu.dispose();
            this.menu = null;
            this.openMenu();
        }
        this.settingsWasPlaying = false;
    }

    private toggleLanguage(): void {
        const next: Language = locale.language === 'zh' ? 'en' : 'zh';
        locale.setLanguage(next);
        this.language = next;
        this.progress.setLanguage(next);

        if (this.settings) {
            this.settings.dispose();
            this.settings = null;
        }
        if (this.menu) {
            this.menu.dispose();
            this.menu = null;
        }
        this.settingsWasPlaying = false;
        this.ending = false;
        this.openMenu();
    }

    private toggleVibration(): boolean {
        const enabled = !this.progress.vibration;
        this.progress.setVibration(enabled);
        this.vibration.setEnabled(enabled);
        return enabled;
    }

    private handleTapAt(x: number, y: number): void {
        if (Date.now() < this.ignoreTapUntil) return;
        const inMenuX = x >= this.screenW - 420 && x <= this.screenW - 275;
        const inMenuY = y >= this.screenH - 100 || y <= 100;
        if (inMenuX && inMenuY) {
            this.togglePause();
            return;
        }
        if (this.state === 'won' || this.state === 'timeout') {
            return;
        }

        this.handleTap();
    }

    private togglePause(): void {
        const now = Date.now();
        if (now - this.lastPauseToggleAt < 280) return;
        this.lastPauseToggleAt = now;
        if (this.settings || this.ending || this.state === 'finale') return;
        if (this.state === 'playing' && !this.finale) {
            this.state = 'paused';
            this.music.pause();
            this.hud.showPausePanel();
        } else if (this.state === 'paused') {
            this.state = 'playing';
            this.music.resume();
            this.hud.hidePausePanel();
        }
    }

    private restart(): void {
        if (this.settings || this.state === 'menu' || this.state === 'finale') return;
        this.build();
    }

    private debugCollectAll(): void {
        if (this.state !== 'playing') return;
        for (const f of this.fragments) {
            if (f.collected) continue;
            f.collected = true;
            f.node.active = false;
            this.collected++;
            this.tone.pickup(this.collected - 1);
        }
        this.refreshHud();
        if (this.collected >= this.level.fragments) {
            this.music.silence();
            this.scheduleOnce(() => {
                if (this.state !== 'finale') return;
                this.music.climax();
            }, 2.5);
            this.startFinale();
        }
    }

    private debugSubtractTime(): void {
        if (this.state !== 'playing') return;
        this.timeLeft = Math.max(0, this.timeLeft - 30);
        if (this.timeLeft <= 0) this.timeout();
        else this.hud.toast(locale.t('game.debugTime'), 1.5);
    }

    private timeText(seconds: number): string {
        const s = Math.max(0, Math.ceil(seconds));
        const m = Math.floor(s / 60);
        const r = s % 60;
        return `${m < 10 ? '0' : ''}${m}:${r < 10 ? '0' : ''}${r}`;
    }

    // ---------------------------------------------------------------------
    // Input
    // ---------------------------------------------------------------------

    private handleDirection(dir: Dir): void {
        if (this.settings || this.ending || this.state === 'menu') return;
        if (this.state === 'won' || this.state === 'timeout') {
            this.restart();
            return;
        }
        if (this.state !== 'playing' || this.finale) return;
        void this.tryMove(dir);
    }

    private handleTap(): void {
        if (this.settings || this.ending || this.state === 'menu') return;
        if (this.state === 'won' || this.state === 'timeout') {
            this.restart();
            return;
        }
    }
}









