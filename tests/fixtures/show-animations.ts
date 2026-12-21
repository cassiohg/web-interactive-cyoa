class FakeEffect {
	readonly target: FakeElement;
	readonly pseudoElement: string | null;
	frames: Keyframe[] = [];

	constructor(target: FakeElement, pseudoElement: string | null = null) {
		this.target = target;
		this.pseudoElement = pseudoElement;
	}

	setKeyframes(frames: Keyframe[]): void { this.frames = frames; }
}

class FakeAnimation {
	readonly effect: FakeEffect;
	currentTime: number | null = 0;
	playState: AnimationPlayState = 'paused';
	plays = 0;
	canceled = false;

	constructor(target: FakeElement, pseudoElement?: string) { this.effect = new FakeEffect(target, pseudoElement); }
	play(): void { this.plays++; this.playState = 'running'; }
	pause(): void { this.playState = 'paused'; }
	cancel(): void { this.canceled = true; this.playState = 'idle'; }
}

class FakeCssAnimation extends FakeAnimation {
	readonly animationName: string;
	constructor(target: FakeElement, name = 'pop', pseudoElement?: string) {
		super(target, pseudoElement);
		this.animationName = name;
	}
}

export class FakeElement {
	readonly ownerDocument = { defaultView: {
		CSSAnimation: FakeCssAnimation,
		CSS: { escape: (name: string) => name },
		getComputedStyle: (element: FakeElement) => ({ display: element.display }),
	} };
	readonly animations: FakeAnimation[] = [];
	readonly cssNames: string[] = [];
	readonly cssPlayStates: string[] = [];
	parentElement: FakeElement | null = null;
	isConnected = true;
	display = 'block';
	carrier?: FakeAnimation;

	getRootNode(): object { return {}; }
	computedStyleMap() {
		return { getAll: (name: string) => name === 'animation-name' ? this.cssNames : this.cssPlayStates };
	}
	getAnimations(): FakeAnimation[] {
		// A completed animation without fill is no longer returned by the browser.
		return this.animations.filter(animation => animation.playState !== 'finished' && animation.playState !== 'idle');
	}
	animate(frames: Keyframe[]): FakeAnimation {
		this.carrier = new FakeAnimation(this);
		this.carrier.effect.setKeyframes(frames);
		this.animations.push(this.carrier);
		return this.carrier;
	}
	addCssAnimation(name?: string, pseudoElement?: string): FakeCssAnimation {
		const animation = new FakeCssAnimation(this, name, pseudoElement);
		this.animations.push(animation);
		if (!pseudoElement) {
			this.cssNames.push(animation.animationName);
			this.cssPlayStates.push('paused');
		}
		return animation;
	}
	asElement(): Element { return this as unknown as Element; }
}
