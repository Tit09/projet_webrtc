const express = require('express');
const https = require('https');
const fs = require('fs');
const { ExpressPeerServer } = require('peer');
const socketIO = require('socket.io');
const path = require('path');

// Initialisation de l'application
const app = express();

// Configuration des certificats pour HTTPS
const options = {
    key: fs.readFileSync('certificats/localhost-key.pem'),
    cert: fs.readFileSync('certificats/localhost.pem')
};

// Création du serveur HTTPS
const server = https.createServer(options, app);

// Configuration du serveur PeerJS
const peerServer = ExpressPeerServer(server, {
    debug: true,
    path: '/peer'
});
app.use('/peerjs', peerServer);

// Configuration du moteur de template EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middleware
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Servir fichiers statiques
app.use(express.static('public'));

// Données en mémoire
const reunions = {};
const utilisateurs = {};

// Routes
app.get('/', (req, res) => {
    res.render('index', { title: 'EC2LT Reunion - Accueil' });
});

app.post('/creer-reunion', (req, res) => {
    const { nomUtilisateur } = req.body;
    if (!nomUtilisateur) {
        return res.render('index', { title: 'EC2LT Reunion - Accueil', erreur: 'Veuillez entrer votre nom' });
    }
    const idReunion = genererIdReunion();
    reunions[idReunion] = { participants: [], createur: nomUtilisateur, dateCreation: new Date() };
    res.redirect(`/reunion/${idReunion}?nom=${encodeURIComponent(nomUtilisateur)}`);
});

app.post('/rejoindre-reunion', (req, res) => {
    const { idReunion, nomUtilisateur } = req.body;
    if (!idReunion || !nomUtilisateur) {
        return res.render('index', { title: 'EC2LT Reunion - Accueil', erreur: 'Veuillez remplir tous les champs' });
    }
    if (!reunions[idReunion]) {
        return res.render('index', { title: 'EC2LT Reunion - Accueil', erreur: 'Cette réunion n\'existe pas' });
    }
    res.redirect(`/reunion/${idReunion}?nom=${encodeURIComponent(nomUtilisateur)}`);
});

app.get('/reunion/:idReunion', (req, res) => {
    const { idReunion } = req.params;
    const nomUtilisateur = req.query.nom;
    if (!nomUtilisateur) return res.redirect('/');
    if (!reunions[idReunion]) {
        return res.render('index', { title: 'EC2LT Reunion - Accueil', erreur: 'Cette réunion n\'existe pas' });
    }
    res.render('reunion', { title: 'EC2LT Reunion', idReunion, nomUtilisateur });
});

// Socket.IO
const io = socketIO(server);

function construireListeParticipants(idReunion) {
    return Object.values(utilisateurs)
        .filter(u => u.idReunion === idReunion)
        .map(u => ({
            peerId: u.peerId,
            nomUtilisateur: u.nomUtilisateur,
            audioActif: !!u.audioActif,
            videoActif: !!u.videoActif,
            mainLevee: !!u.mainLevee,
            partageEcran: !!u.partageEcran
        }));
}

io.on('connection', (socket) => {
    console.log('Nouvelle connexion:', socket.id);

    socket.on('rejoindre-reunion', (data) => {
        const { idReunion, nomUtilisateur, peerId } = data;
        if (!reunions[idReunion]) {
            socket.emit('erreur', 'Cette réunion n\'existe pas');
            return;
        }

        socket.join(idReunion);

        utilisateurs[socket.id] = {
            peerId,
            nomUtilisateur,
            idReunion,
            audioActif: true,
            videoActif: true,
            mainLevee: false,
            partageEcran: false
        };

        if (!reunions[idReunion].participants.includes(peerId)) {
            reunions[idReunion].participants.push(peerId);
        }

        // informer les autres
        socket.to(idReunion).emit('nouvel-utilisateur', {
            peerId,
            nomUtilisateur,
            audioActif: true,
            videoActif: true
        });

        // envoyer participants existants
        const participantsExistants = construireListeParticipants(idReunion).filter(p => p.peerId !== peerId);
        socket.emit('participants-existants', participantsExistants);

        // mise à jour globale
        io.to(idReunion).emit('mise-a-jour-participants', construireListeParticipants(idReunion));
    });

    // Lever la main
    socket.on('lever-main', () => {
        const utilisateur = utilisateurs[socket.id];
        if (utilisateur) {
            utilisateur.mainLevee = true;
            io.to(utilisateur.idReunion).emit('main-levee', { nomUtilisateur: utilisateur.nomUtilisateur });
            io.to(utilisateur.idReunion).emit('mise-a-jour-participants', construireListeParticipants(utilisateur.idReunion));
        }
    });

    // Baiser la main
    socket.on('baisser-main', () => {
        const utilisateur = utilisateurs[socket.id];
        if (utilisateur) {
            utilisateur.mainLevee = false;
            io.to(utilisateur.idReunion).emit('main-baissee', { nomUtilisateur: utilisateur.nomUtilisateur });
            io.to(utilisateur.idReunion).emit('mise-a-jour-participants', construireListeParticipants(utilisateur.idReunion));
        }
    });


    // Demarrer partage ecran
    socket.on('demarrer-partage-ecran', () => {
        const utilisateur = utilisateurs[socket.id];
        if (utilisateur) {
            // marquer comme partage d'écran et prévenir
            utilisateur.partageEcran = true;
            socket.to(utilisateur.idReunion).emit('partage-ecran-demarre', {
                peerId: utilisateur.peerId,
                nomUtilisateur: utilisateur.nomUtilisateur
            });
            io.to(utilisateur.idReunion).emit('mise-a-jour-participants', construireListeParticipants(utilisateur.idReunion));
        }
    });

    socket.on('arreter-partage-ecran', () => {
        const utilisateur = utilisateurs[socket.id];
        if (utilisateur) {
            utilisateur.partageEcran = false;
            socket.to(utilisateur.idReunion).emit('partage-ecran-arrete', {
                peerId: utilisateur.peerId
            });
            io.to(utilisateur.idReunion).emit('mise-a-jour-participants', construireListeParticipants(utilisateur.idReunion));
        }
    });

    // Changement audio
    socket.on('changement-audio', (data) => {
        const utilisateur = utilisateurs[socket.id];
        if (utilisateur) {
            utilisateur.audioActif = data.actif;
            socket.to(utilisateur.idReunion).emit('audio-change', {
                peerId: utilisateur.peerId,
                actif: data.actif
            });
            io.to(utilisateur.idReunion).emit('mise-a-jour-participants', construireListeParticipants(utilisateur.idReunion));
        }
    });

    // Changement video
    socket.on('changement-video', (data) => {
        const utilisateur = utilisateurs[socket.id];
        if (utilisateur) {
            utilisateur.videoActif = data.actif;
            socket.to(utilisateur.idReunion).emit('video-change', {
                peerId: utilisateur.peerId,
                actif: data.actif
            });
            io.to(utilisateur.idReunion).emit('mise-a-jour-participants', construireListeParticipants(utilisateur.idReunion));
        }
    });

    // Déconnexion
    socket.on('disconnect', () => {
        console.log('Déconnexion:', socket.id);
        const utilisateur = utilisateurs[socket.id];
        if (utilisateur) {
            const { idReunion, peerId } = utilisateur;
            socket.to(idReunion).emit('utilisateur-deconnecte', { peerId });

            if (reunions[idReunion]) {
                reunions[idReunion].participants = reunions[idReunion].participants.filter(p => p !== peerId);
                if (reunions[idReunion].participants.length === 0) delete reunions[idReunion];
            }

            delete utilisateurs[socket.id];
            io.to(idReunion).emit('mise-a-jour-participants', construireListeParticipants(idReunion));
        }
    });
});

// Génération d'ID
function genererIdReunion() {
    return Math.random().toString(36).substring(2, 10).toUpperCase();
}

// Démarrage serveur
const PORT = 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Serveur HTTPS démarré sur le port ${PORT}`);
    console.log(`Accédez à l'application via: https://localhost:${PORT}`);

    const os = require('os');
    const interfaces = os.networkInterfaces();
    console.log('\nAdresses IP disponibles:');
    Object.keys(interfaces).forEach(name => {
        interfaces[name].forEach(iface => {
            if (iface.family === 'IPv4' && !iface.internal) {
                console.log(`  ${name}: https://${iface.address}:${PORT}`);
            }
        });
    });
});
