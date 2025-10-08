const socket = io();

const createQuizForm = document.getElementById('create-quiz-form');
const questionsContainer = document.getElementById('questions-container');
const addQuestionBtn = document.getElementById('add-question-btn');
const quizTitleInput = document.getElementById('quiz-title');
const formTitle = document.getElementById('form-title');
const saveQuizBtn = document.getElementById('save-quiz-btn');

let questionCount = 0;
let editMode = false;
let quizIdToEdit = null;

// Função que cria o HTML para uma nova pergunta
function addQuestion(data = {}) {
    questionCount++;
    const questionDiv = document.createElement('div');
    questionDiv.classList.add('question-block');
    questionDiv.dataset.questionIndex = questionCount;

    const questionType = data.questionType || 'multiple_choice';

    questionDiv.innerHTML = `
        <hr>
        <h4>Pergunta ${questionCount}</h4>
        <input type="text" class="question-title" placeholder="Texto da Pergunta" value="${data.title || ''}" required>
        <select class="question-type-select">
            <option value="multiple_choice" ${questionType === 'multiple_choice' ? 'selected' : ''}>Múltipla Escolha</option>
            <option value="true_false" ${questionType === 'true_false' ? 'selected' : ''}>Verdadeiro / Falso</option>
        </select>
        <div class="options-wrapper"></div>
    `;
    questionsContainer.appendChild(questionDiv);
    
    const optionsWrapper = questionDiv.querySelector('.options-wrapper');
    renderOptions(optionsWrapper, questionType, data);

    questionDiv.querySelector('.question-type-select').addEventListener('change', (event) => {
        renderOptions(optionsWrapper, event.target.value);
    });
}

// Função que renderiza as opções de resposta (Múltipla Escolha vs V/F)
function renderOptions(wrapper, type, data = {}) {
    wrapper.innerHTML = '';
    const answerOptions = type === 'true_false'
        ? [{ text: 'Verdadeiro' }, { text: 'Falso' }]
        : (data.options || ['', '', '', '']).map(opt => ({ text: opt }));
    
    const numOptions = type === 'true_false' ? 2 : 4;

    for (let i = 0; i < numOptions; i++) {
        const optionHTML = `
            <div class="answer-option">
                <input type="radio" name="correct_answer_${questionCount}" value="${i}" ${data.correctAnswer === i ? 'checked' : ''} required>
                <input type="text" class="option" placeholder="Opção ${i + 1}" value="${answerOptions[i]?.text || ''}" ${type === 'true_false' ? 'readonly' : ''} required>
            </div>
        `;
        wrapper.innerHTML += optionHTML;
    }
}

addQuestionBtn.addEventListener('click', () => addQuestion());

// Lógica de Submissão do Formulário
createQuizForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const quizData = {
        title: quizTitleInput.value,
        questions: []
    };

    document.querySelectorAll('.question-block').forEach(block => {
        const title = block.querySelector('.question-title').value;
        const questionType = block.querySelector('.question-type-select').value;
        const options = Array.from(block.querySelectorAll('.option')).map(input => input.value);
        const correctAnswer = parseInt(block.querySelector('input[type="radio"]:checked').value);

        quizData.questions.push({ title, questionType, options, correctAnswer });
    });

    if (editMode) {
        socket.emit('updateQuiz', { quizId: quizIdToEdit, quizData });
    } else {
        socket.emit('createQuiz', quizData);
    }
});

socket.on('quizSavedSuccessfully', () => {
    alert('Quiz salvo com sucesso!');
    window.location.href = '/admin-panel.html';
});

// --- LÓGICA DE EDIÇÃO ---
window.addEventListener('load', () => {
    const urlParams = new URLSearchParams(window.location.search);
    quizIdToEdit = urlParams.get('edit');

    if (quizIdToEdit) {
        editMode = true;
        formTitle.textContent = 'Editar Quiz';
        saveQuizBtn.textContent = 'Atualizar Quiz';
        socket.emit('getQuizForEdit', quizIdToEdit);
    } else {
        addQuestion(); // Adiciona a primeira pergunta em branco para um novo quiz
    }
});

socket.on('quizDataForEdit', (quiz) => {
    quizTitleInput.value = quiz.title;
    quiz.questions.forEach(questionData => {
        addQuestion(questionData);
    });
});