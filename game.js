import * as THREE from 'three';
import * as CANNON from 'cannon-es';

class WiiBowlingGame {
    constructor() {
        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.world = null;
        this.room = null;
        
        this.isMobile = this.detectMobile();
        this.isDesktop = !this.isMobile;
        
        this.playerLanes = new Map();
        this.myLaneIndex = 0;
        this.totalLanes = 8;
        
        this.bowlingBalls = new Map();
        this.pins = new Map();
        this.playerFigures = new Map();
        
        this.gyroData = { alpha: 0, beta: 0, gamma: 0 };
        this.isHoldingBall = false;
        this.hasThrown = false;
        
        this.depthEstimation = null;
        this.playerDepth = 0;
        
        // Initialize pose data object
        this.poseData = {
            head: { x: 0, y: 0, z: 0 },
            leftShoulder: { x: 0, y: 0, z: 0 },
            rightShoulder: { x: 0, y: 0, z: 0 },
            leftElbow: { x: 0, y: 0, z: 0 },
            rightElbow: { x: 0, y: 0, z: 0 },
            leftWrist: { x: 0, y: 0, z: 0 },
            rightWrist: { x: 0, y: 0, z: 0 },
            leftHip: { x: 0, y: 0, z: 0 },
            rightHip: { x: 0, y: 0, z: 0 },
            leftKnee: { x: 0, y: 0, z: 0 },
            rightKnee: { x: 0, y: 0, z: 0 },
            leftAnkle: { x: 0, y: 0, z: 0 },
            rightAnkle: { x: 0, y: 0, z: 0 }
        };
        
        this.init();
    }
    
    detectMobile() {
        return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || 
               (window.innerWidth <= 768);
    }
    
    async init() {
        await this.setupMultiplayer();
        
        if (this.isMobile) {
            this.setupMobileControls();
            document.getElementById('mobileControls').style.display = 'flex';
        } else {
            this.setupDesktopGame();
            this.setupDepthEstimation();
            this.setupBodyTracking();
        }
        
        this.setupUI();
    }
    
    async setupMultiplayer() {
        this.room = new WebsimSocket();
        await this.room.initialize();
        
        // Initialize player state
        this.room.updatePresence({
            deviceType: this.isMobile ? 'mobile' : 'desktop',
            laneIndex: this.myLaneIndex,
            score: 0,
            frame: 1,
            isHoldingBall: false,
            gyro: { alpha: 0, beta: 0, gamma: 0 },
            depth: 0,
            ballPosition: { x: 0, y: 0, z: 0 },
            ballVelocity: { x: 0, y: 0, z: 0 },
            poseData: this.poseData
        });
        
        this.room.subscribePresence((presence) => {
            this.updatePlayersUI();
            this.handlePlayerUpdates(presence);
        });
        
        this.room.onmessage = (event) => {
            const data = event.data;
            switch (data.type) {
                case 'connected':
                    console.log(`Player connected: ${data.username}`);
                    this.assignLane(data.clientId);
                    break;
                case 'disconnected':
                    console.log(`Player disconnected: ${data.username}`);
                    this.removeLane(data.clientId);
                    break;
                case 'ball_thrown':
                    if (this.isDesktop) {
                        this.handleBallThrow(data);
                    }
                    break;
            }
        };
        
        this.updateConnectionStatus(true);
    }
    
    assignLane(clientId) {
        if (!this.playerLanes.has(clientId)) {
            const availableLanes = Array.from({length: this.totalLanes}, (_, i) => i)
                .filter(i => !Array.from(this.playerLanes.values()).includes(i));
            
            if (availableLanes.length > 0) {
                const laneIndex = availableLanes[0];
                this.playerLanes.set(clientId, laneIndex);
                
                if (clientId === this.room.clientId) {
                    this.myLaneIndex = laneIndex;
                }
                
                if (this.isDesktop) {
                    this.createLane(laneIndex);
                }
            }
        }
    }
    
    setupDesktopGame() {
        this.setupThreeJS();
        this.setupPhysics();
        this.createBowlingAlley();
        this.startRenderLoop();
    }
    
    setupThreeJS() {
        const canvas = document.getElementById('gameCanvas');
        
        // Scene
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x87CEEB);
        
        // Camera - First person view closer to the lane
        this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
        this.camera.position.set(0, 1.8, 8);
        this.camera.lookAt(0, 0, -20);
        
        // Renderer
        this.renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        
        // Lighting
        const ambientLight = new THREE.AmbientLight(0x404040, 0.4);
        this.scene.add(ambientLight);
        
        const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
        directionalLight.position.set(0, 50, 20);
        directionalLight.castShadow = true;
        directionalLight.shadow.mapSize.width = 2048;
        directionalLight.shadow.mapSize.height = 2048;
        this.scene.add(directionalLight);
        
        // Spot lights for each lane
        for (let i = 0; i < this.totalLanes; i++) {
            const spotlight = new THREE.SpotLight(0xffffff, 0.5);
            spotlight.position.set((i - 3.5) * 4, 20, -30);
            spotlight.target.position.set((i - 3.5) * 4, 0, -50);
            spotlight.castShadow = true;
            this.scene.add(spotlight);
            this.scene.add(spotlight.target);
        }
    }
    
    setupPhysics() {
        this.world = new CANNON.World();
        this.world.gravity.set(0, -9.82, 0);
        this.world.broadphase = new CANNON.NaiveBroadphase();
    }
    
    createBowlingAlley() {
        // Create multiple lanes
        for (let i = 0; i < this.totalLanes; i++) {
            this.createLane(i);
        }
    }
    
    createLane(laneIndex) {
        const laneOffset = (laneIndex - 3.5) * 4;
        
        // Lane floor
        const laneGeometry = new THREE.PlaneGeometry(3, 60);
        const laneMaterial = new THREE.MeshLambertMaterial({ 
            color: laneIndex === this.myLaneIndex ? 0x8B4513 : 0x654321 
        });
        const lane = new THREE.Mesh(laneGeometry, laneMaterial);
        lane.rotation.x = -Math.PI / 2;
        lane.position.set(laneOffset, 0, -25);
        lane.receiveShadow = true;
        this.scene.add(lane);
        
        // Lane physics
        const laneShape = new CANNON.Plane();
        const laneBody = new CANNON.Body({ mass: 0 });
        laneBody.addShape(laneShape);
        laneBody.position.set(laneOffset, 0, -25);
        laneBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
        this.world.addBody(laneBody);
        
        // Left gutter
        const gutterGeometry = new THREE.PlaneGeometry(0.8, 60);
        const gutterMaterial = new THREE.MeshLambertMaterial({ color: 0x2C2C2C });
        const leftGutter = new THREE.Mesh(gutterGeometry, gutterMaterial);
        leftGutter.rotation.x = -Math.PI / 2;
        leftGutter.position.set(laneOffset - 1.9, -0.1, -25);
        leftGutter.receiveShadow = true;
        this.scene.add(leftGutter);
        
        // Gutter physics - left
        const leftGutterShape = new CANNON.Plane();
        const leftGutterBody = new CANNON.Body({ mass: 0 });
        leftGutterBody.addShape(leftGutterShape);
        leftGutterBody.position.set(laneOffset - 1.9, -0.1, -25);
        leftGutterBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
        this.world.addBody(leftGutterBody);
        
        // Right gutter
        const rightGutter = new THREE.Mesh(gutterGeometry, gutterMaterial);
        rightGutter.rotation.x = -Math.PI / 2;
        rightGutter.position.set(laneOffset + 1.9, -0.1, -25);
        rightGutter.receiveShadow = true;
        this.scene.add(rightGutter);
        
        // Gutter physics - right
        const rightGutterShape = new CANNON.Plane();
        const rightGutterBody = new CANNON.Body({ mass: 0 });
        rightGutterBody.addShape(rightGutterShape);
        rightGutterBody.position.set(laneOffset + 1.9, -0.1, -25);
        rightGutterBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
        this.world.addBody(rightGutterBody);
        
        // Gutter side walls to contain balls
        const wallGeometry = new THREE.BoxGeometry(0.1, 0.3, 60);
        const wallMaterial = new THREE.MeshLambertMaterial({ color: 0x1C1C1C });
        
        // Left wall
        const leftWall = new THREE.Mesh(wallGeometry, wallMaterial);
        leftWall.position.set(laneOffset - 2.3, 0.15, -25);
        this.scene.add(leftWall);
        
        const leftWallShape = new CANNON.Box(new CANNON.Vec3(0.05, 0.15, 30));
        const leftWallBody = new CANNON.Body({ mass: 0 });
        leftWallBody.addShape(leftWallShape);
        leftWallBody.position.copy(leftWall.position);
        this.world.addBody(leftWallBody);
        
        // Right wall
        const rightWall = new THREE.Mesh(wallGeometry, wallMaterial);
        rightWall.position.set(laneOffset + 2.3, 0.15, -25);
        this.scene.add(rightWall);
        
        const rightWallShape = new CANNON.Box(new CANNON.Vec3(0.05, 0.15, 30));
        const rightWallBody = new CANNON.Body({ mass: 0 });
        rightWallBody.addShape(rightWallShape);
        rightWallBody.position.copy(rightWall.position);
        this.world.addBody(rightWallBody);
        
        // Pins
        this.createPins(laneIndex, laneOffset);
        
        // Ball return
        const ballReturnGeometry = new THREE.CylinderGeometry(0.3, 0.3, 0.5, 16);
        const ballReturnMaterial = new THREE.MeshLambertMaterial({ color: 0x333333 });
        const ballReturn = new THREE.Mesh(ballReturnGeometry, ballReturnMaterial);
        ballReturn.position.set(laneOffset - 1, 0.25, 5);
        this.scene.add(ballReturn);
        
        // Create bowling ball for this lane
        this.createBowlingBall(laneIndex, laneOffset);
        
        // Create player figure for this lane
        this.createPlayerFigure(laneIndex, laneOffset);
        
        // Lane markers
        const markerGeometry = new THREE.CylinderGeometry(0.05, 0.05, 0.1, 8);
        const markerMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff });
        for (let j = 0; j < 7; j++) {
            const marker = new THREE.Mesh(markerGeometry, markerMaterial);
            marker.position.set(laneOffset, 0.05, -5 - j * 5);
            this.scene.add(marker);
        }
    }
    
    createPins(laneIndex, laneOffset) {
        const pinPositions = [
            [0, 0], [0.5, 1], [-0.5, 1], [1, 2], [0, 2], [-1, 2],
            [1.5, 3], [0.5, 3], [-0.5, 3], [-1.5, 3]
        ];
        
        // Realistic bowling pin dimensions (properly scaled)
        // Real pins: 15" tall, 4.75" diameter at base, 2.03" at neck
        const pinHeight = 1.5;        // Increased from 0.8
        const pinBaseRadius = 0.25;   // Increased from 0.12
        const pinNeckRadius = 0.12;   // Increased from 0.05
        
        // Create pin geometry with proper shape
        const pinGeometry = new THREE.CylinderGeometry(
            pinNeckRadius,    // radius top
            pinBaseRadius,    // radius bottom  
            pinHeight,        // height
            12               // radial segments
        );
        
        // Add pin stripes material
        const pinMaterial = new THREE.MeshLambertMaterial({ 
            color: 0xFFF8DC,
            transparent: false
        });
        
        // Physics shape for pins
        const pinShape = new CANNON.Cylinder(pinNeckRadius, pinBaseRadius, pinHeight, 12);
        
        pinPositions.forEach((pos, index) => {
            const pin = new THREE.Mesh(pinGeometry, pinMaterial);
            pin.position.set(laneOffset + pos[0] * 0.45, pinHeight / 2, -45 - pos[1] * 0.45); // Increased spacing from 0.35 to 0.45
            pin.castShadow = true;
            pin.receiveShadow = true;
            this.scene.add(pin);
            
            // Add red stripes to pins
            const stripeGeometry = new THREE.RingGeometry(pinNeckRadius * 0.9, pinBaseRadius * 0.9, 12);
            const stripeMaterial = new THREE.MeshLambertMaterial({ color: 0xFF0000 });
            const stripe1 = new THREE.Mesh(stripeGeometry, stripeMaterial);
            stripe1.rotation.x = Math.PI / 2;
            stripe1.position.set(pin.position.x, pinHeight * 0.3, pin.position.z);
            this.scene.add(stripe1);
            
            const stripe2 = new THREE.Mesh(stripeGeometry, stripeMaterial);
            stripe2.rotation.x = Math.PI / 2;
            stripe2.position.set(pin.position.x, pinHeight * 0.7, pin.position.z);
            this.scene.add(stripe2);
            
            const pinBody = new CANNON.Body({ mass: 1.6 }); // Real pin weight ~3.5 lbs
            pinBody.addShape(pinShape);
            pinBody.position.copy(pin.position);
            // Add slight stabilization by setting initial angular velocity to zero
            pinBody.angularVelocity.set(0, 0, 0);
            pinBody.velocity.set(0, 0, 0);
            this.world.addBody(pinBody);
            
            const pinId = `${laneIndex}-${index}`;
            this.pins.set(pinId, { mesh: pin, body: pinBody });
        });
    }
    
    createBowlingBall(laneIndex, laneOffset) {
        const ballGeometry = new THREE.SphereGeometry(0.3, 32, 32);
        const ballMaterial = new THREE.MeshLambertMaterial({ color: 0xff0000 });
        const ball = new THREE.Mesh(ballGeometry, ballMaterial);
        // Position ball on top of ball return
        ball.position.set(laneOffset - 1, 0.8, 5);
        ball.castShadow = true;
        this.scene.add(ball);
        
        const ballShape = new CANNON.Sphere(0.3);
        const ballBody = new CANNON.Body({ mass: 7 });
        ballBody.addShape(ballShape);
        ballBody.position.copy(ball.position);
        this.world.addBody(ballBody);
        
        this.bowlingBalls.set(laneIndex, { mesh: ball, body: ballBody });
    }
    
    createPlayerFigure(laneIndex, laneOffset) {
        const figureGroup = new THREE.Group();
        
        // Improved head proportions
        const headGeometry = new THREE.SphereGeometry(0.15, 16, 16);
        const headMaterial = new THREE.MeshLambertMaterial({ color: 0xFFDBB5 });
        const head = new THREE.Mesh(headGeometry, headMaterial);
        head.position.set(0, 1.65, 0);
        head.castShadow = true;
        figureGroup.add(head);
        
        // Better proportioned torso
        const torsoGeometry = new THREE.CylinderGeometry(0.2, 0.25, 0.8, 12);
        const torsoMaterial = new THREE.MeshLambertMaterial({ color: 0x4169E1 });
        const torso = new THREE.Mesh(torsoGeometry, torsoMaterial);
        torso.position.set(0, 1.1, 0);
        torso.castShadow = true;
        figureGroup.add(torso);
        
        // Improved arm proportions and positioning
        const upperArmGeometry = new THREE.CylinderGeometry(0.05, 0.06, 0.35, 8);
        const forearmGeometry = new THREE.CylinderGeometry(0.04, 0.05, 0.35, 8);
        const armMaterial = new THREE.MeshLambertMaterial({ color: 0xFFDBB5 });
        
        // Left upper arm with pivot at shoulder
        const leftUpperArm = new THREE.Mesh(upperArmGeometry, armMaterial);
        leftUpperArm.position.set(0, -0.175, 0);
        leftUpperArm.castShadow = true;
        
        const leftShoulderPivot = new THREE.Group();
        leftShoulderPivot.position.set(-0.3, 1.4, 0);
        leftShoulderPivot.add(leftUpperArm);
        figureGroup.add(leftShoulderPivot);
        
        // Right upper arm with pivot at shoulder
        const rightUpperArm = new THREE.Mesh(upperArmGeometry, armMaterial);
        rightUpperArm.position.set(0, -0.175, 0);
        rightUpperArm.castShadow = true;
        
        const rightShoulderPivot = new THREE.Group();
        rightShoulderPivot.position.set(0.3, 1.4, 0);
        rightShoulderPivot.add(rightUpperArm);
        figureGroup.add(rightShoulderPivot);
        
        // Left forearm with pivot at elbow
        const leftForearm = new THREE.Mesh(forearmGeometry, armMaterial);
        leftForearm.position.set(0, -0.175, 0);
        leftForearm.castShadow = true;
        
        const leftElbowPivot = new THREE.Group();
        leftElbowPivot.position.set(0, -0.35, 0);
        leftUpperArm.add(leftElbowPivot);
        leftElbowPivot.add(leftForearm);
        
        // Right forearm with pivot at elbow
        const rightForearm = new THREE.Mesh(forearmGeometry, armMaterial);
        rightForearm.position.set(0, -0.175, 0);
        rightForearm.castShadow = true;
        
        const rightElbowPivot = new THREE.Group();
        rightElbowPivot.position.set(0, -0.35, 0);
        rightUpperArm.add(rightElbowPivot);
        rightElbowPivot.add(rightForearm);
        
        // Improved leg proportions
        const upperLegGeometry = new THREE.CylinderGeometry(0.08, 0.1, 0.45, 8);
        const lowerLegGeometry = new THREE.CylinderGeometry(0.06, 0.08, 0.45, 8);
        const legMaterial = new THREE.MeshLambertMaterial({ color: 0x2F4F4F });
        
        // Left upper leg with pivot at hip
        const leftUpperLeg = new THREE.Mesh(upperLegGeometry, legMaterial);
        leftUpperLeg.position.set(0, -0.225, 0);
        leftUpperLeg.castShadow = true;
        
        const leftHipPivot = new THREE.Group();
        leftHipPivot.position.set(-0.12, 0.7, 0);
        leftHipPivot.add(leftUpperLeg);
        figureGroup.add(leftHipPivot);
        
        // Right upper leg with pivot at hip
        const rightUpperLeg = new THREE.Mesh(upperLegGeometry, legMaterial);
        rightUpperLeg.position.set(0, -0.225, 0);
        rightUpperLeg.castShadow = true;
        
        const rightHipPivot = new THREE.Group();
        rightHipPivot.position.set(0.12, 0.7, 0);
        rightHipPivot.add(rightUpperLeg);
        figureGroup.add(rightHipPivot);
        
        // Left lower leg with pivot at knee
        const leftLowerLeg = new THREE.Mesh(lowerLegGeometry, legMaterial);
        leftLowerLeg.position.set(0, -0.225, 0);
        leftLowerLeg.castShadow = true;
        
        const leftKneePivot = new THREE.Group();
        leftKneePivot.position.set(0, -0.45, 0);
        leftUpperLeg.add(leftKneePivot);
        leftKneePivot.add(leftLowerLeg);
        
        // Right lower leg with pivot at knee
        const rightLowerLeg = new THREE.Mesh(lowerLegGeometry, legMaterial);
        rightLowerLeg.position.set(0, -0.225, 0);
        rightLowerLeg.castShadow = true;
        
        const rightKneePivot = new THREE.Group();
        rightKneePivot.position.set(0, -0.45, 0);
        rightUpperLeg.add(rightKneePivot);
        rightKneePivot.add(rightLowerLeg);
        
        // Position figure at the lane
        figureGroup.position.set(laneOffset, 0, 6);
        this.scene.add(figureGroup);
        
        // Store figure parts for animation with proper pivot references
        const figureParts = {
            group: figureGroup,
            head,
            torso,
            leftShoulderPivot,
            rightShoulderPivot,
            leftElbowPivot,
            rightElbowPivot,
            leftHipPivot,
            rightHipPivot,
            leftKneePivot,
            rightKneePivot,
            // Store previous rotations for smooth interpolation
            prevRotations: {
                leftShoulder: { x: 0, y: 0, z: 0 },
                rightShoulder: { x: 0, y: 0, z: 0 },
                leftElbow: { x: 0, y: 0, z: 0 },
                rightElbow: { x: 0, y: 0, z: 0 },
                leftHip: { x: 0, y: 0, z: 0 },
                rightHip: { x: 0, y: 0, z: 0 },
                leftKnee: { x: 0, y: 0, z: 0 },
                rightKnee: { x: 0, y: 0, z: 0 }
            },
            // Track last pose data timestamp
            lastPoseUpdate: Date.now(),
            // Idle animation state
            idleTime: 0
        };
        
        this.playerFigures.set(laneIndex, figureParts);
    }
    
    setupMobileControls() {
        const bowlingBall = document.getElementById('bowlingBall');
        
        // Touch events
        bowlingBall.addEventListener('touchstart', (e) => {
            e.preventDefault();
            this.isHoldingBall = true;
            this.room.updatePresence({ isHoldingBall: true });
            this.room.send({ type: 'ball_grabbed', echo: false });
        });
        
        bowlingBall.addEventListener('touchend', (e) => {
            e.preventDefault();
            if (this.isHoldingBall) {
                this.throwBall();
            }
        });
        
        // Mouse events for testing
        bowlingBall.addEventListener('mousedown', (e) => {
            this.isHoldingBall = true;
            this.room.updatePresence({ isHoldingBall: true });
            this.room.send({ type: 'ball_grabbed', echo: false });
        });
        
        bowlingBall.addEventListener('mouseup', (e) => {
            if (this.isHoldingBall) {
                this.throwBall();
            }
        });
        
        // Gyroscope
        this.requestGyroPermission();
    }
    
    async requestGyroPermission() {
        if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
            const permission = await DeviceMotionEvent.requestPermission();
            if (permission === 'granted') {
                this.setupGyroscope();
            }
        } else {
            this.setupGyroscope();
        }
    }
    
    setupGyroscope() {
        window.addEventListener('deviceorientation', (event) => {
            this.gyroData = {
                alpha: event.alpha || 0,
                beta: event.beta || 0,
                gamma: event.gamma || 0
            };
            
            document.getElementById('alpha').textContent = Math.round(this.gyroData.alpha);
            document.getElementById('beta').textContent = Math.round(this.gyroData.beta);
            document.getElementById('gamma').textContent = Math.round(this.gyroData.gamma);
            
            if (this.isHoldingBall) {
                this.room.updatePresence({ 
                    gyro: this.gyroData,
                    isHoldingBall: true 
                });
            }
        });
    }
    
    throwBall() {
        if (!this.isHoldingBall) return;
        
        this.isHoldingBall = false;
        this.hasThrown = true;
        
        // Calculate throw velocity based on gyro data
        const throwVelocity = {
            x: (this.gyroData.gamma || 0) * 0.1,
            y: 0,
            z: -Math.abs(this.gyroData.beta || 0) * 0.3 - 10
        };
        
        this.room.send({
            type: 'ball_thrown',
            velocity: throwVelocity,
            gyro: this.gyroData,
            echo: false
        });
        
        this.room.updatePresence({ 
            isHoldingBall: false,
            ballVelocity: throwVelocity 
        });
        
        setTimeout(() => {
            this.hasThrown = false;
        }, 3000);
    }
    
    async setupDepthEstimation() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ 
                video: { facingMode: 'user' } 
            });
            
            const video = document.createElement('video');
            video.srcObject = stream;
            video.play();
            
            // Simple depth estimation based on face size
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            
            setInterval(() => {
                if (video.videoWidth > 0) {
                    canvas.width = video.videoWidth;
                    canvas.height = video.videoHeight;
                    ctx.drawImage(video, 0, 0);
                    
                    // Simple depth estimation (placeholder)
                    // In a real implementation, you'd use face detection
                    this.playerDepth = Math.random() * 5 + 5; // 5-10 units
                    
                    this.room.updatePresence({ depth: this.playerDepth });
                }
            }, 100);
            
        } catch (error) {
            console.log('Camera access denied or not available');
        }
    }
    
    async setupSimpleDepthEstimation() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ 
                video: { facingMode: 'user' } 
            });
            
            const video = document.createElement('video');
            video.srcObject = stream;
            video.play();
            
            // Simple depth estimation based on face size
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            
            setInterval(() => {
                if (video.videoWidth > 0) {
                    canvas.width = video.videoWidth;
                    canvas.height = video.videoHeight;
                    ctx.drawImage(video, 0, 0);
                    
                    // Simple depth estimation (placeholder)
                    // In a real implementation, you'd use face detection
                    this.playerDepth = Math.random() * 5 + 5; // 5-10 units
                    
                    this.room.updatePresence({ depth: this.playerDepth });
                }
            }, 100);
            
        } catch (error) {
            console.log('Camera access denied or not available');
        }
    }
    
    async setupBodyTracking() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ 
                video: { 
                    facingMode: 'user',
                    width: { ideal: 640 },
                    height: { ideal: 480 }
                } 
            });
            
            const video = document.createElement('video');
            video.srcObject = stream;
            video.style.position = 'absolute';
            video.style.top = '10px';
            video.style.right = '10px';
            video.style.width = '160px';
            video.style.height = '120px';
            video.style.zIndex = '1000';
            video.style.border = '2px solid #fff';
            video.style.borderRadius = '8px';
            video.autoplay = true;
            video.muted = true;
            document.body.appendChild(video);
            
            // Load MediaPipe Pose
            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/@mediapipe/pose@0.5.1675469404/pose.js';
            document.head.appendChild(script);
            
            script.onload = () => {
                const pose = new Pose({
                    locateFile: (file) => {
                        return `https://cdn.jsdelivr.net/npm/@mediapipe/pose@0.5.1675469404/${file}`;
                    }
                });
                
                pose.setOptions({
                    modelComplexity: 1,
                    smoothLandmarks: true,
                    enableSegmentation: false,
                    smoothSegmentation: true,
                    minDetectionConfidence: 0.5,
                    minTrackingConfidence: 0.5
                });
                
                pose.onResults((results) => {
                    if (results.poseLandmarks && results.poseLandmarks.length > 0) {
                        this.processPoseData(results.poseLandmarks);
                    }
                });
                
                const processFrame = async () => {
                    if (video.videoWidth > 0) {
                        await pose.send({ image: video });
                    }
                    requestAnimationFrame(processFrame);
                };
                
                video.addEventListener('loadeddata', () => {
                    processFrame();
                });
                
                this.bodyTracking = pose;
            };
            
        } catch (error) {
            console.log('Camera access denied or MediaPipe not available:', error);
            // Fallback to simple depth estimation
            this.setupSimpleDepthEstimation();
        }
    }
    
    processPoseData(landmarks) {
        // MediaPipe pose landmark indices
        const landmarkMap = {
            head: 0,
            leftShoulder: 11,
            rightShoulder: 12,
            leftElbow: 13,
            rightElbow: 14,
            leftWrist: 15,
            rightWrist: 16,
            leftHip: 23,
            rightHip: 24,
            leftKnee: 25,
            rightKnee: 26,
            leftAnkle: 27,
            rightAnkle: 28
        };
        
        // Update pose data with safety checks and visibility thresholds
        Object.keys(landmarkMap).forEach(joint => {
            const landmark = landmarks[landmarkMap[joint]];
            if (landmark && this.poseData[joint]) {
                // Only update if landmark is detected with reasonable confidence
                const visibility = landmark.visibility || 0;
                const isVisible = visibility > 0.3; // Lower threshold for better hand/arm tracking
                
                if (isVisible) {
                    this.poseData[joint] = {
                        x: (landmark.x - 0.5) * 2, // Normalize to -1 to 1
                        y: (0.5 - landmark.y) * 2, // Flip Y and normalize
                        z: landmark.z || 0,
                        visibility: visibility
                    };
                } else {
                    // Keep previous position but mark as not visible
                    if (this.poseData[joint]) {
                        this.poseData[joint].visibility = 0;
                    }
                }
            }
        });
        
        // Update depth based on shoulder distance with safety checks
        if (this.poseData.leftShoulder && this.poseData.rightShoulder && 
            this.poseData.leftShoulder.visibility > 0.3 && this.poseData.rightShoulder.visibility > 0.3) {
            const shoulderDistance = Math.abs(this.poseData.leftShoulder.x - this.poseData.rightShoulder.x);
            this.playerDepth = Math.max(0, (0.5 - shoulderDistance) * 10);
        }
        
        // Update figure animation
        this.updatePlayerFigure();
        
        // Broadcast pose data
        this.room.updatePresence({ 
            poseData: this.poseData,
            depth: this.playerDepth 
        });
    }
    
    updatePlayerFigure() {
        const figure = this.playerFigures.get(this.myLaneIndex);
        if (!figure) return;
        
        const currentTime = Date.now();
        const timeSinceLastUpdate = currentTime - figure.lastPoseUpdate;
        
        // Check if we have recent pose data (within last 500ms)
        const hasRecentPoseData = timeSinceLastUpdate < 500;
        
        if (hasRecentPoseData) {
            figure.lastPoseUpdate = currentTime;
            figure.idleTime = 0;
            this.animateFromPoseData(figure);
        } else {
            // Use idle animation
            figure.idleTime = currentTime;
            this.animateIdle(figure);
        }
        
        // Move figure based on depth
        if (this.playerDepth !== undefined) {
            const targetZ = 6 - this.playerDepth * 0.5;
            figure.group.position.z += (targetZ - figure.group.position.z) * 0.1;
        }
    }
    
    animateFromPoseData(figure) {
        const pose = this.poseData;
        const smoothing = 0.2; // Slightly faster response for better hand tracking
        
        // Helper function to calculate joint rotation with constraints and visibility check
        const calculateJointRotation = (joint1, joint2, axis = 'z', constraintMin = -Math.PI/2, constraintMax = Math.PI/2) => {
            if (!joint1 || !joint2) {
                return null; // Return null if joints don't exist
            }
            
            // Check visibility - if either joint is not visible enough, return null
            const minVisibility = 0.2; // Lower threshold for better tracking
            if (joint1.visibility < minVisibility || joint2.visibility < minVisibility) {
                return null;
            }
            
            let angle = 0;
            switch(axis) {
                case 'x':
                    angle = Math.atan2(joint2.z - joint1.z, joint2.y - joint1.y);
                    break;
                case 'y':
                    angle = Math.atan2(joint2.x - joint1.x, joint2.z - joint1.z);
                    break;
                case 'z':
                default:
                    angle = Math.atan2(joint2.y - joint1.y, joint2.x - joint1.x);
                    break;
            }
            
            // Apply constraints
            return Math.max(constraintMin, Math.min(constraintMax, angle));
        };
        
        // Helper function to smoothly interpolate rotation
        const smoothRotation = (currentRot, targetRot, prevRot, smoothingFactor) => {
            if (targetRot === null) {
                // If no target, slowly return to neutral position
                return prevRot + (0 - prevRot) * (smoothingFactor * 0.5);
            }
            return prevRot + (targetRot - prevRot) * smoothingFactor;
        };
        
        // Animate shoulders with better tracking
        const leftShoulderAngle = calculateJointRotation(pose.leftShoulder, pose.leftElbow, 'z', -Math.PI * 0.8, Math.PI/3);
        const leftShoulderTargetZ = smoothRotation(
            figure.leftShoulderPivot.rotation.z, 
            leftShoulderAngle, 
            figure.prevRotations.leftShoulder.z, 
            smoothing
        );
        figure.leftShoulderPivot.rotation.z = leftShoulderTargetZ;
        figure.prevRotations.leftShoulder.z = leftShoulderTargetZ;
        
        const rightShoulderAngle = calculateJointRotation(pose.rightShoulder, pose.rightElbow, 'z', -Math.PI/3, Math.PI * 0.8);
        const rightShoulderTargetZ = smoothRotation(
            figure.rightShoulderPivot.rotation.z, 
            rightShoulderAngle, 
            figure.prevRotations.rightShoulder.z, 
            smoothing
        );
        figure.rightShoulderPivot.rotation.z = rightShoulderTargetZ;
        figure.prevRotations.rightShoulder.z = rightShoulderTargetZ;
        
        // Animate elbows with better hand tracking
        const leftElbowAngle = calculateJointRotation(pose.leftElbow, pose.leftWrist, 'z', -Math.PI * 0.7, Math.PI/4);
        const leftElbowTargetZ = smoothRotation(
            figure.leftElbowPivot.rotation.z, 
            leftElbowAngle, 
            figure.prevRotations.leftElbow.z, 
            smoothing
        );
        figure.leftElbowPivot.rotation.z = leftElbowTargetZ;
        figure.prevRotations.leftElbow.z = leftElbowTargetZ;
        
        const rightElbowAngle = calculateJointRotation(pose.rightElbow, pose.rightWrist, 'z', -Math.PI/4, Math.PI * 0.7);
        const rightElbowTargetZ = smoothRotation(
            figure.rightElbowPivot.rotation.z, 
            rightElbowAngle, 
            figure.prevRotations.rightElbow.z, 
            smoothing
        );
        figure.rightElbowPivot.rotation.z = rightElbowTargetZ;
        figure.prevRotations.rightElbow.z = rightElbowTargetZ;
        
        // Animate hips
        const leftHipAngle = calculateJointRotation(pose.leftHip, pose.leftKnee, 'x', -Math.PI/4, Math.PI/2);
        const leftHipTargetX = smoothRotation(
            figure.leftHipPivot.rotation.x, 
            leftHipAngle, 
            figure.prevRotations.leftHip.x, 
            smoothing
        );
        figure.leftHipPivot.rotation.x = leftHipTargetX;
        figure.prevRotations.leftHip.x = leftHipTargetX;
        
        const rightHipAngle = calculateJointRotation(pose.rightHip, pose.rightKnee, 'x', -Math.PI/4, Math.PI/2);
        const rightHipTargetX = smoothRotation(
            figure.rightHipPivot.rotation.x, 
            rightHipAngle, 
            figure.prevRotations.rightHip.x, 
            smoothing
        );
        figure.rightHipPivot.rotation.x = rightHipTargetX;
        figure.prevRotations.rightHip.x = rightHipTargetX;
        
        // Animate knees
        const leftKneeAngle = calculateJointRotation(pose.leftKnee, pose.leftAnkle, 'x', -Math.PI/2, 0.1);
        const leftKneeTargetX = smoothRotation(
            figure.leftKneePivot.rotation.x, 
            leftKneeAngle, 
            figure.prevRotations.leftKnee.x, 
            smoothing
        );
        figure.leftKneePivot.rotation.x = leftKneeTargetX;
        figure.prevRotations.leftKnee.x = leftKneeTargetX;
        
        const rightKneeAngle = calculateJointRotation(pose.rightKnee, pose.rightAnkle, 'x', -Math.PI/2, 0.1);
        const rightKneeTargetX = smoothRotation(
            figure.rightKneePivot.rotation.x, 
            rightKneeAngle, 
            figure.prevRotations.rightKnee.x, 
            smoothing
        );
        figure.rightKneePivot.rotation.x = rightKneeTargetX;
        figure.prevRotations.rightKnee.x = rightKneeTargetX;
        
        // Head tracking with better responsiveness
        if (pose.head && pose.head.visibility > 0.3) {
            const headTiltX = pose.head.y * 0.4; // Increased sensitivity for nod
            const headTiltY = pose.head.x * 0.5; // Increased sensitivity for turn
            figure.head.rotation.x += (headTiltX - figure.head.rotation.x) * smoothing;
            figure.head.rotation.y += (headTiltY - figure.head.rotation.y) * smoothing;
        } else {
            // Return head to neutral if not visible
            figure.head.rotation.x += (0 - figure.head.rotation.x) * (smoothing * 0.5);
            figure.head.rotation.y += (0 - figure.head.rotation.y) * (smoothing * 0.5);
        }
    }
    
    animateIdle(figure) {
        const time = figure.idleTime * 0.001; // Convert to seconds
        const smoothing = 0.05;
        
        // Gentle breathing animation for torso
        const breatheAmount = Math.sin(time * 2) * 0.02;
        figure.torso.scale.y = 1 + breatheAmount;
        
        // Subtle swaying animation
        const swayAmount = Math.sin(time * 0.8) * 0.1;
        figure.group.rotation.z += (swayAmount - figure.group.rotation.z) * smoothing;
        
        // Return arms to neutral position
        const neutralArmRotation = -0.2; // Slightly down
        figure.leftShoulderPivot.rotation.z += (neutralArmRotation - figure.leftShoulderPivot.rotation.z) * smoothing;
        figure.rightShoulderPivot.rotation.z += (-neutralArmRotation - figure.rightShoulderPivot.rotation.z) * smoothing;
        
        // Return elbows to neutral
        figure.leftElbowPivot.rotation.z += (0 - figure.leftElbowPivot.rotation.z) * smoothing;
        figure.rightElbowPivot.rotation.z += (0 - figure.rightElbowPivot.rotation.z) * smoothing;
        
        // Return legs to neutral
        figure.leftHipPivot.rotation.x += (0 - figure.leftHipPivot.rotation.x) * smoothing;
        figure.rightHipPivot.rotation.x += (0 - figure.rightHipPivot.rotation.x) * smoothing;
        figure.leftKneePivot.rotation.x += (0 - figure.leftKneePivot.rotation.x) * smoothing;
        figure.rightKneePivot.rotation.x += (0 - figure.rightKneePivot.rotation.x) * smoothing;
        
        // Return head to neutral
        figure.head.rotation.x += (0 - figure.head.rotation.x) * smoothing;
        figure.head.rotation.y += (0 - figure.head.rotation.y) * smoothing;
    }
    
    handlePlayerUpdates(presence) {
        Object.keys(presence).forEach(clientId => {
            const player = presence[clientId];
            
            if (player.deviceType === 'mobile' && this.isDesktop) {
                // Update ball position based on mobile input
                this.updateBallFromMobile(clientId, player);
            }
            
            // Update other players' figures
            if (clientId !== this.room.clientId && player.poseData) {
                this.updateOtherPlayerFigure(clientId, player);
            }
        });
    }
    
    updateOtherPlayerFigure(clientId, playerData) {
        const laneIndex = this.playerLanes.get(clientId);
        if (laneIndex === undefined) return;
        
        const figure = this.playerFigures.get(laneIndex);
        if (!figure) return;
        
        // Update figure position based on depth
        if (playerData.depth !== undefined) {
            const targetZ = 6 - playerData.depth * 0.5;
            figure.group.position.z += (targetZ - figure.group.position.z) * 0.1;
        }
        
        // Update figure pose based on pose data
        if (playerData.poseData) {
            const pose = playerData.poseData;
            const smoothing = 0.15;
            
            // Helper function for safe rotation updates
            const safeRotationUpdate = (pivot, currentRot, joint1, joint2, axis = 'z') => {
                if (!joint1 || !joint2 || !joint1.visibility || !joint2.visibility) {
                    return;
                }
                
                if (joint1.visibility > 0.2 && joint2.visibility > 0.2) {
                    let angle = 0;
                    switch(axis) {
                        case 'x':
                            angle = Math.atan2(joint2.z - joint1.z, joint2.y - joint1.y);
                            break;
                        case 'y':
                            angle = Math.atan2(joint2.x - joint1.x, joint2.z - joint1.z);
                            break;
                        case 'z':
                        default:
                            angle = Math.atan2(joint2.y - joint1.y, joint2.x - joint1.x);
                            break;
                    }
                    
                    // Apply constraints based on joint type
                    let constrainedAngle = angle;
                    if (axis === 'z') {
                        constrainedAngle = Math.max(-Math.PI, Math.min(Math.PI, angle));
                    } else if (axis === 'x') {
                        constrainedAngle = Math.max(-Math.PI/2, Math.min(Math.PI/2, angle));
                    }
                    
                    pivot.rotation[axis] += (constrainedAngle - pivot.rotation[axis]) * smoothing;
                }
            };
            
            // Animate arms with better error handling
            safeRotationUpdate(figure.leftShoulderPivot, figure.leftShoulderPivot.rotation.z, 
                             pose.leftShoulder, pose.leftElbow, 'z');
            safeRotationUpdate(figure.rightShoulderPivot, figure.rightShoulderPivot.rotation.z, 
                             pose.rightShoulder, pose.rightElbow, 'z');
            safeRotationUpdate(figure.leftElbowPivot, figure.leftElbowPivot.rotation.z, 
                             pose.leftElbow, pose.leftWrist, 'z');
            safeRotationUpdate(figure.rightElbowPivot, figure.rightElbowPivot.rotation.z, 
                             pose.rightElbow, pose.rightWrist, 'z');
            
            // Animate legs
            safeRotationUpdate(figure.leftHipPivot, figure.leftHipPivot.rotation.x, 
                             pose.leftHip, pose.leftKnee, 'x');
            safeRotationUpdate(figure.rightHipPivot, figure.rightHipPivot.rotation.x, 
                             pose.rightHip, pose.rightKnee, 'x');
            safeRotationUpdate(figure.leftKneePivot, figure.leftKneePivot.rotation.x, 
                             pose.leftKnee, pose.leftAnkle, 'x');
            safeRotationUpdate(figure.rightKneePivot, figure.rightKneePivot.rotation.x, 
                             pose.rightKnee, pose.rightAnkle, 'x');
            
            // Head tracking for other players
            if (pose.head && pose.head.visibility > 0.3) {
                const headTiltX = pose.head.y * 0.3;
                const headTiltY = pose.head.x * 0.3;
                figure.head.rotation.x += (headTiltX - figure.head.rotation.x) * smoothing;
                figure.head.rotation.y += (headTiltY - figure.head.rotation.y) * smoothing;
            }
            
            // Update timestamp for this figure
            figure.lastPoseUpdate = Date.now();
        } else {
            // Apply idle animation for other players too
            const currentTime = Date.now();
            if (currentTime - figure.lastPoseUpdate > 500) {
                figure.idleTime = currentTime;
                this.animateIdle(figure);
            }
        }
    }
    
    updateBallFromMobile(clientId, playerData) {
        const laneIndex = this.playerLanes.get(clientId);
        if (laneIndex === undefined) return;
        
        const ball = this.bowlingBalls.get(laneIndex);
        if (!ball) return;
        
        if (playerData.isHoldingBall) {
            // Position ball based on gyro data
            const laneOffset = (laneIndex - 3.5) * 4;
            const gyro = playerData.gyro || { alpha: 0, beta: 0, gamma: 0 };
            
            ball.mesh.position.x = laneOffset + (gyro.gamma || 0) * 0.02;
            ball.mesh.position.z = 5 - (playerData.depth || 0) * 0.5;
            ball.body.position.copy(ball.mesh.position);
            ball.body.velocity.set(0, 0, 0);
        }
    }
    
    handleBallThrow(data) {
        const laneIndex = this.playerLanes.get(data.clientId);
        if (laneIndex === undefined) return;
        
        const ball = this.bowlingBalls.get(laneIndex);
        if (!ball) return;
        
        // Apply throw velocity
        ball.body.velocity.set(
            data.velocity.x,
            data.velocity.y,
            data.velocity.z
        );
    }
    
    setupUI() {
        this.updatePlayersUI();
        this.updateConnectionStatus(true);
        
        // Hide device detection after connection
        setTimeout(() => {
            document.getElementById('deviceDetection').style.display = 'none';
        }, 3000);
    }
    
    updatePlayersUI() {
        const playerList = document.getElementById('playerList');
        playerList.innerHTML = '';
        
        Object.keys(this.room.peers).forEach(clientId => {
            const peer = this.room.peers[clientId];
            const presence = this.room.presence[clientId] || {};
            
            const playerItem = document.createElement('div');
            playerItem.className = 'player-item';
            
            const avatar = document.createElement('img');
            avatar.src = peer.avatarUrl;
            avatar.className = 'player-avatar';
            
            const info = document.createElement('div');
            info.innerHTML = `
                <div>${peer.username}</div>
                <div style="font-size: 12px; opacity: 0.7;">
                    ${presence.deviceType || 'unknown'} - Lane ${presence.laneIndex + 1}
                </div>
            `;
            
            playerItem.appendChild(avatar);
            playerItem.appendChild(info);
            playerList.appendChild(playerItem);
        });
    }
    
    updateConnectionStatus(connected) {
        const status = document.getElementById('connectionStatus');
        status.textContent = connected ? 'Connected' : 'Disconnected';
        status.className = connected ? 'connected' : 'disconnected';
    }
    
    startRenderLoop() {
        const animate = () => {
            requestAnimationFrame(animate);
            
            // Update physics
            this.world.step(1/60);
            
            // Sync physics with graphics
            this.bowlingBalls.forEach((ball) => {
                ball.mesh.position.copy(ball.body.position);
                ball.mesh.quaternion.copy(ball.body.quaternion);
            });
            
            this.pins.forEach((pin) => {
                pin.mesh.position.copy(pin.body.position);
                pin.mesh.quaternion.copy(pin.body.quaternion);
            });
            
            // Camera follows player's lane in first person view
            const targetX = (this.myLaneIndex - 3.5) * 4;
            this.camera.position.x += (targetX - this.camera.position.x) * 0.1;
            this.camera.position.y = 1.8; // Keep camera at eye level
            this.camera.position.z = 8; // Keep camera close to player position
            
            this.renderer.render(this.scene, this.camera);
        };
        
        animate();
    }
    
    removeLane(clientId) {
        this.playerLanes.delete(clientId);
    }
}

// Initialize the game
const game = new WiiBowlingGame();

// Handle window resize
window.addEventListener('resize', () => {
    if (game.camera && game.renderer) {
        game.camera.aspect = window.innerWidth / window.innerHeight;
        game.camera.updateProjectionMatrix();
        game.renderer.setSize(window.innerWidth, window.innerHeight);
    }
});