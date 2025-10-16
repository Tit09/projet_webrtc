let socket;
let peer;
let monStreamLocal;
let streamPartageEcran;
let connexionsPeers = new Map();
let audioActif = true;
let videoActif = true;
let partageEcranActif = false;
let enregistrementActif = false;
let mainLevee = false;
let mediaRecorder;
let morceauxEnregistrement = [];

// Éléments DOM
let monVideo, videosDistantes, listeParticipants;
let boutonAudio, boutonVideo, boutonPartageEcran, boutonQuitter, boutonMain, boutonEnregistrement;
let messageStatut, videoPartageEcran, partageEcranContainer;

function initialiserReunion(idReunion, nomUtilisateur) {
    console.log('Initialisation réunion:', idReunion, nomUtilisateur);
    obtenirElementsDOM();
    configurerGestionnaires();
    initialiserSocket();
    initialiserPeer(idReunion, nomUtilisateur);
    obtenirStreamLocal();
}

// Références DOM
function obtenirElementsDOM() {
    monVideo = document.getElementById('monVideo');
    videosDistantes = document.getElementById('videosDistantes');
    listeParticipants = document.getElementById('listeParticipants');
    boutonAudio = document.getElementById('boutonAudio');
    boutonVideo = document.getElementById('boutonVideo');
    boutonPartageEcran = document.getElementById('boutonPartageEcran');
    boutonQuitter = document.getElementById('boutonQuitter');
    boutonMain = document.getElementById('boutonMain');
    boutonEnregistrement = document.getElementById('boutonEnregistrement');
    messageStatut = document.getElementById('messageStatut');
    videoPartageEcran = document.getElementById('videoPartageEcran');
    partageEcranContainer = document.getElementById('partageEcranContainer');
}

// Gestionnaires des boutons
function configurerGestionnaires() {
    boutonAudio.addEventListener('click', () => {
        audioActif = !audioActif;
        if (monStreamLocal) monStreamLocal.getAudioTracks().forEach(p => p.enabled = audioActif);
        mettreAJourBoutonAudio();
        socket.emit('changement-audio', { actif: audioActif });
    });

    boutonVideo.addEventListener('click', () => {
        videoActif = !videoActif;
        if (monStreamLocal) monStreamLocal.getVideoTracks().forEach(p => p.enabled = videoActif);
        mettreAJourBoutonVideo();
        socket.emit('changement-video', { actif: videoActif });
    });

    boutonPartageEcran.addEventListener('click', () => {
        if (partageEcranActif) arreterPartageEcran();
        else commencerPartageEcran();
    });

    boutonMain.addEventListener('click', () => {
        mainLevee = !mainLevee;
        if (mainLevee) {
            socket.emit('lever-main');
            afficherMessage('Vous avez levé la main ✋');
        } else {
            socket.emit('baisser-main');
            afficherMessage('Vous avez baissé la main 👋');
        }
        mettreAJourBoutonMain();
    });

    boutonEnregistrement.addEventListener('click', () => {
        if (enregistrementActif) arreterEnregistrement();
        else demarrerEnregistrement();
    });

    boutonQuitter.addEventListener('click', () => {
        if (confirm('Voulez-vous quitter la réunion ?')) window.location.href = '/';
    });

    // Initialisation des icônes
    mettreAJourBoutonAudio();
    mettreAJourBoutonVideo();
    mettreAJourBoutonPartage();
    mettreAJourBoutonMain();
    mettreAJourBoutonEnregistrement();
}

// Socket.IO
function initialiserSocket() {
    socket = io();

    socket.on('nouvel-utilisateur', data => {
        afficherMessage(`${data.nomUtilisateur} a rejoint`);
        setTimeout(() => appellerUtilisateur(data.peerId, data.nomUtilisateur), 1000);
    });

    socket.on('participants-existants', participants => {
        participants.forEach(p => setTimeout(() => appellerUtilisateur(p.peerId, p.nomUtilisateur), 1000));
    });

    socket.on('mise-a-jour-participants', participants => mettreAJourListeParticipants(participants));

    socket.on('utilisateur-deconnecte', data => {
        if (connexionsPeers.has(data.peerId)) connexionsPeers.get(data.peerId).close();
        retirerVideoDistante(data.peerId);
        masquerPartageEcranDistant(data.peerId);
        afficherMessage('Un participant a quitté');
    });

    // Partage d’écran
    socket.on('demarrer-partage-ecran', data => {
        afficherMessage(`${data.nomUtilisateur} partage son écran`);
        if (data.peerId !== peer.id) {
            afficherPartageEcranDistant(data.peerId, data.stream);
        }
    });

    socket.on('arreter-partage-ecran', data => {
        if (data.peerId !== peer.id) masquerPartageEcranDistant(data.peerId);
        afficherMessage('Partage d’écran arrêté');
    });

    // Levée et baisse de main
    socket.on('main-levee', data => afficherMessage(`${data.nomUtilisateur} a levé la main ✋`));
    socket.on('main-baissee', data => afficherMessage(`${data.nomUtilisateur} a baissé la main 👋`));
}

// PeerJS
function initialiserPeer(idReunion, nomUtilisateur) {
    const peerHost = window.location.hostname;
    const peerPort = window.location.port || (location.protocol === 'https:' ? 443 : 80);
    const peerPath = '/peerjs/peer';

    peer = new Peer(undefined, { host: peerHost, port: peerPort, path: peerPath, secure: location.protocol === 'https:' });

    peer.on('open', peerId => {
        socket.emit('rejoindre-reunion', { idReunion, nomUtilisateur, peerId });
    });

    peer.on('call', call => {
        if (monStreamLocal) {
            call.answer(monStreamLocal);
            call.on('stream', stream => ajouterVideoDistante(call.peer, stream));
            connexionsPeers.set(call.peer, call);
        }
    });
}

// Flux local
function obtenirStreamLocal() {
    navigator.mediaDevices.getUserMedia({ video: true, audio: true })
        .then(stream => {
            monStreamLocal = stream;
            monVideo.srcObject = stream;
        })
        .catch(() => afficherMessage('Impossible d’accéder à la caméra/microphone'));
}

// Appels PeerJS
function appellerUtilisateur(peerId, nom) {
    if (!monStreamLocal) return;
    const appel = peer.call(peerId, monStreamLocal);
    appel.on('stream', stream => ajouterVideoDistante(peerId, stream, nom));
    connexionsPeers.set(peerId, appel);
}

// Gestion vidéos
function ajouterVideoDistante(peerId, stream, nom = 'Participant') {
    let conteneur = document.getElementById(`video-${peerId}`);
    if (!conteneur) {
        conteneur = document.createElement('div');
        conteneur.id = `video-${peerId}`;
        conteneur.className = 'video-distant';

        const video = document.createElement('video');
        video.autoplay = true;
        video.playsInline = true;
        video.srcObject = stream;

        const label = document.createElement('div');
        label.className = 'video-label';
        label.textContent = nom;

        conteneur.appendChild(video);
        conteneur.appendChild(label);
        videosDistantes.appendChild(conteneur);
    } else {
        conteneur.querySelector('video').srcObject = stream;
    }
}

function retirerVideoDistante(peerId) {
    const vid = document.getElementById(`video-${peerId}`);
    if (vid) vid.remove();
}

// Partage d’écran
function commencerPartageEcran() {
    navigator.mediaDevices.getDisplayMedia({ video: true })
        .then(stream => {
            streamPartageEcran = stream;
            videoPartageEcran.srcObject = stream;
            partageEcranContainer.style.display = 'block';
            partageEcranActif = true;
            mettreAJourBoutonPartage();

            // Remplacer la piste vidéo pour tous les peers
            connexionsPeers.forEach(conn => {
                const sender = conn.peerConnection.getSenders().find(s => s.track && s.track.kind === 'video');
                if (sender) sender.replaceTrack(stream.getVideoTracks()[0]);
            });

            // Quand le partage se termine
            stream.getVideoTracks()[0].onended = () => arreterPartageEcran();

            socket.emit('demarrer-partage-ecran', { peerId: peer.id, nomUtilisateur: 'Vous', stream });
        })
        .catch(() => afficherMessage('Partage d’écran refusé'));
}

function arreterPartageEcran() {
    if (streamPartageEcran) streamPartageEcran.getTracks().forEach(t => t.stop());
    streamPartageEcran = null;
    partageEcranContainer.style.display = 'none';
    partageEcranActif = false;
    mettreAJourBoutonPartage();

    // Restaurer la caméra pour tous les peers
    if (monStreamLocal) {
        connexionsPeers.forEach(conn => {
            const sender = conn.peerConnection.getSenders().find(s => s.track && s.track.kind === 'video');
            if (sender && monStreamLocal.getVideoTracks()[0]) {
                sender.replaceTrack(monStreamLocal.getVideoTracks()[0]);
            }
        });
    }

    socket.emit('arreter-partage-ecran', { peerId: peer.id });
}

// Afficher le partage d’écran d’un autre participant
function afficherPartageEcranDistant(peerId, stream) {
    let conteneur = document.getElementById(`video-partage-${peerId}`);
    if (!conteneur) {
        conteneur = document.createElement('div');
        conteneur.id = `video-partage-${peerId}`;
        conteneur.className = 'video-partage-distant';

        const video = document.createElement('video');
        video.autoplay = true;
        video.playsInline = true;
        video.srcObject = stream;

        conteneur.appendChild(video);
        videosDistantes.appendChild(conteneur);
    } else {
        conteneur.querySelector('video').srcObject = stream;
    }
}

function masquerPartageEcranDistant(peerId) {
    const conteneur = document.getElementById(`video-partage-${peerId}`);
    if (conteneur) conteneur.remove();
}

// Enregistrement
function demarrerEnregistrement() {
    if (!monStreamLocal) return afficherMessage('Aucun flux à enregistrer');
    const flux = new MediaStream(monStreamLocal.getTracks());
    mediaRecorder = new MediaRecorder(flux);
    morceauxEnregistrement = [];
    mediaRecorder.ondataavailable = e => morceauxEnregistrement.push(e.data);
    mediaRecorder.onstop = () => {
        const blob = new Blob(morceauxEnregistrement, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Reunion_${new Date().toISOString()}.webm`;
        a.click();
    };
    mediaRecorder.start();
    enregistrementActif = true;
    mettreAJourBoutonEnregistrement();
    afficherMessage('Enregistrement démarré 🎥');
}

function arreterEnregistrement() {
    if (mediaRecorder && enregistrementActif) {
        mediaRecorder.stop();
        enregistrementActif = false;
        mettreAJourBoutonEnregistrement();
        afficherMessage('Enregistrement arrêté ✅');
    }
}

// Liste des participants
function mettreAJourListeParticipants(participants) {
    listeParticipants.innerHTML = '';
    participants.forEach(p => {
        const item = document.createElement('div');
        item.className = 'participant-item';
        item.dataset.nom = p.nomUtilisateur;
        item.innerHTML = `<span>${p.nomUtilisateur} ${p.mainLevee ? '✋' : ''}</span>`;
        listeParticipants.appendChild(item);
    });
}

// UI et messages
function afficherMessage(msg) {
    messageStatut.textContent = msg;
    messageStatut.style.display = 'block';
    setTimeout(() => messageStatut.style.display = 'none', 2500);
}

function mettreAJourBoutonAudio() {
    boutonAudio.innerHTML = audioActif ? '🔊 Audio Activé' : '🔇 Audio Coupé';
}
function mettreAJourBoutonVideo() {
    boutonVideo.innerHTML = videoActif ? '🎥 Vidéo Activée' : '🚫 Vidéo Coupée';
}
function mettreAJourBoutonPartage() {
    boutonPartageEcran.innerHTML = partageEcranActif ? '🖥️ Arrêter le Partage' : '🖥️ Partager l’Écran';
}
function mettreAJourBoutonMain() {
    boutonMain.innerHTML = mainLevee ? '✋ Baisser la main' : '✋ Lever la main';
}
function mettreAJourBoutonEnregistrement() {
    boutonEnregistrement.innerHTML = enregistrementActif ? '⏹️ Arrêter Enregistrement' : '🎬 Démarrer Enregistrement';
}
