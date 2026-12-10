import { createPinia } from 'pinia';
import { createApp } from 'vue';
import OrderDashboard from './components/OrderDashboard.vue';
import './styles.css';

createApp(OrderDashboard).use(createPinia()).mount('#app');
