const socket = io();

const createQuizForm = document.getElementById('create-quiz-form');
const questionsContainer = document.getElementById('questions-container');
const addQuestionBtn = document.getElementById('add-question-btn');
const quizTitleInput = document.getElementById('quiz-title');
const quizTimeInput = document.getElementById('quiz-time');
const formTitle = document.getElementById('form-title');
const saveQuizBtn = document.getElementById('save-quiz-btn');

let questionCount = 0;
let editMode = false;
let quizIdToEdit = null;

// Função para renumerar as perguntas após uma exclusão
function renumberQuestions() {
    const allQuestionBlocks = document.querySelectorAll('.question-block');
    questionCount = allQuestionBlocks.length; // Atualiza a contagem global
    allQuestionBlocks.forEach((block, index) => {
        const newQuestionNumber = index + 1;
        // Atualiza o título H4
        block.querySelector('h4').firstChild.textContent = `Pergunta ${newQuestionNumber} `;
        
        // Atualiza o 'name' dos botões de rádio para manter o grupo correto
        block.querySelectorAll('input[type="radio"]').forEach(radio => {
            radio.name = `correct_answer_${newQuestionNumber}`;
        });
    });
}

// Função que cria o HTML para uma nova pergunta (com o botão de excluir)
function addQuestion(data = {}) {
    questionCount++;
    const questionDiv = document.createElement('div');
    questionDiv.classList.add('question-block');
    
    const questionType = data.questionType || 'multiple_choice';

    questionDiv.innerHTML = `
        <hr>
        <h4>Pergunta ${questionCount} <button type="button" class="delete-question-btn">Excluir</button></h4>
        <textarea class="question-title" rows="2" placeholder="Texto da Pergunta" required></textarea>
        <select class="question-type-select">
            <option value="multiple_choice" ${questionType === 'multiple_choice' ? 'selected' : ''}>Múltipla Escolha</option>
            <option value="true_false" ${questionType === 'true_false' ? 'selected' : ''}>Verdadeiro / Falso</option>
        </select>
        <div class="options-wrapper"></div>
        <textarea class="question-comment" rows="3" placeholder="Comentário exibido após a resposta (opcional)"></textarea>
    `;
    questionDiv.querySelector('.question-title').value = data.title || '';
    questionDiv.querySelector('.question-comment').value = data.comment || '';
    questionsContainer.appendChild(questionDiv);

    // Lógica do botão de exclusão
    questionDiv.querySelector('.delete-question-btn').addEventListener('click', (event) => {
        // Impede a exclusão se for a última pergunta
        if (document.querySelectorAll('.question-block').length <= 1) {
            alert('Um quiz deve ter pelo menos uma pergunta.');
            return;
        }
        
        const blockToRemove = event.target.closest('.question-block');
        blockToRemove.remove();
        renumberQuestions(); // Chama a função para renumerar
    });
    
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
    const questionNumber = wrapper.closest('.question-block').querySelector('h4').firstChild.textContent.replace('Pergunta ', '').trim();

    for (let i = 0; i < numOptions; i++) {
        const optionHTML = `
            <div class="answer-option">
                <input type="radio" name="correct_answer_${questionNumber}" value="${i}" ${data.correctAnswer === i ? 'checked' : ''} required>
                <textarea class="option" rows="2" placeholder="Opção ${i + 1}" ${type === 'true_false' ? 'readonly' : ''} required></textarea>
            </div>
        `;
        wrapper.innerHTML += optionHTML;
    }
    // Preenche os textos depois (assim aspas e quebras de linha não quebram o HTML)
    wrapper.querySelectorAll('.option').forEach((field, i) => { field.value = answerOptions[i]?.text || ''; });
}

addQuestionBtn.addEventListener('click', () => addQuestion());

// Lógica de Submissão do Formulário
createQuizForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const quizData = {
        title: quizTitleInput.value,
        timeLimit: parseInt(quizTimeInput.value, 10) || 50,
        questions: []
    };

    document.querySelectorAll('.question-block').forEach(block => {
        const title = block.querySelector('.question-title').value;
        const questionType = block.querySelector('.question-type-select').value;
        const options = Array.from(block.querySelectorAll('.option')).map(input => input.value);
        const correctAnswerInput = block.querySelector('input[type="radio"]:checked');
        
        if (!correctAnswerInput) {
            alert('Por favor, selecione uma resposta correta para cada pergunta.');
            throw new Error("Resposta correta não selecionada.");
        }
        
        const correctAnswer = parseInt(correctAnswerInput.value);
        const comment = block.querySelector('.question-comment').value.trim();
        quizData.questions.push({ title, questionType, options, correctAnswer, comment });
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

// Lógica de Edição
window.addEventListener('load', () => {
    const urlParams = new URLSearchParams(window.location.search);
    quizIdToEdit = urlParams.get('edit');

    if (quizIdToEdit) {
        editMode = true;
        formTitle.textContent = 'Editar Quiz';
        saveQuizBtn.textContent = 'Atualizar Quiz';
        socket.emit('getQuizForEdit', quizIdToEdit);
    } else {
        addQuestion();
    }
});

socket.on('quizDataForEdit', (quiz) => {
    quizTitleInput.value = quiz.title;
    quizTimeInput.value = quiz.timeLimit || 50;
    questionsContainer.innerHTML = ''; // Limpa o container antes de preencher
    questionCount = 0; // Reseta a contagem
    quiz.questions.forEach(questionData => {
        addQuestion(questionData);
    });
});