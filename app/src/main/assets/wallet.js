'use strict';
const screen = document.querySelector('#screen');
const rates = {USD:1, INR:83, EUR:0.92, GBP:0.79};
const names = {USD:'US dollar', INR:'Indian rupee', EUR:'Euro', GBP:'British pound'};
const currencies = Object.keys(rates);
let account, wallet;
let supabaseSession=null;
let supabaseUser=null;
const SUPABASE_URL='https://qxvweqlljalfacihxvme.supabase.co';
const SUPABASE_ANON_KEY='sb_publishable_DgLNbPH67L4RG1uVTFhUjA_xF05xZMq';
const money = (c, cents) => new Intl.NumberFormat('en', {style:'currency',currency:c}).format(cents/100);
const safe = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
async function supa(path, options={}) {
    const headers={'apikey':SUPABASE_ANON_KEY,'Content-Type':'application/json',...(options.headers||{})};
    if(supabaseSession?.access_token) headers.Authorization='Bearer '+supabaseSession.access_token;
    const response=await fetch(SUPABASE_URL+path,{...options,headers});
    const body=await response.text();
    let data=null;try{data=body?JSON.parse(body):null;}catch{}
    if(!response.ok) throw Error(data?.msg||data?.message||data?.error_description||data?.error||'Supabase request failed.');
    return data;
}
async function loadRemoteWallets(userId){
    const [inr,usd]=await Promise.all([
        supa('/rest/v1/wallets_inr?user_id=eq.'+encodeURIComponent(userId)+'&select=balance').catch(()=>[]),
        supa('/rest/v1/wallets_usd?user_id=eq.'+encodeURIComponent(userId)+'&select=balance').catch(()=>[])
    ]);
    return {USD:Number(usd?.[0]?.balance||0)*100,INR:Number(inr?.[0]?.balance||0)*100,EUR:0,GBP:0};
}
async function loadRemoteAccount(userId){
    const rows=await supa('/rest/v1/profiles?id=eq.'+encodeURIComponent(userId)+'&select=*');
    if(!rows?.[0]) throw Error('Profile was not created. Apply the SwiftX profile schema in Supabase first.');
    const profile=rows[0];
    let pin=null;try{if(profile.pin_hash&&profile.pin_salt)pin={hash:profile.pin_hash,salt:JSON.parse(profile.pin_salt)};}catch{}
    const [deposits,transactions]=await Promise.all([
        supa('/rest/v1/deposits?user_id=eq.'+encodeURIComponent(userId)+'&select=*&order=created_at.desc').catch(()=>[]),
        supa('/rest/v1/transactions?or=(sender_id.eq.'+encodeURIComponent(userId)+',receiver_id.eq.'+encodeURIComponent(userId)+')&select=*&order=created_at.desc').catch(()=>[])
    ]);
    const depositHistory=(deposits||[]).map(d=>({kind:'deposit',title:'Wallet deposit',from:d.currency,amount:Number(d.amount)*100,time:new Date(d.created_at).getTime(),status:d.status}));
    const transactionHistory=(transactions||[]).map(t=>({kind:'transfer',title:t.sender_id===userId?'Transfer sent':'Transfer received',from:t.source_currency,amount:Number(t.source_amount)*100,to:t.target_currency,received:Number(t.target_amount)*100,time:new Date(t.created_at).getTime(),status:t.status}));
    return {...profile,pin,balances:await loadRemoteWallets(userId),history:[...depositHistory,...transactionHistory].sort((a,b)=>b.time-a.time)};
}
async function saveRemoteTransfer(t, send){
    if(!supabaseUser) throw Error('Sign in before making a transaction.');
    await supa('/rest/v1/rpc/execute_android_transfer',{method:'POST',body:JSON.stringify({p_sender_id:supabaseUser.id,p_receiver_id:send?null:supabaseUser.id,p_source_currency:t.from,p_target_currency:t.to,p_source_amount:t.amount/100,p_target_amount:t.received/100,p_fx_rate:rates[t.to]/rates[t.from],p_fee_amount:0,p_note:send?'Bank transfer':'Currency exchange',p_recipient_name:t.recipientName||null,p_recipient_account:t.recipientBank?.accountName||null,p_recipient_holder:t.recipientBank?.accountHolder||null,p_recipient_ifsc:t.recipientBank?.ifsc||null})});
    wallet=await loadRemoteAccount(supabaseUser.id);
}
function render(html) {
    screen.innerHTML = html + '<p role="alert" id="error"></p>';
    window.scrollTo(0,0);
}
const el = id => document.getElementById(id);
function auth(create=false) {
    const createFields=create?'<label>Full name<input id="fullName" required maxlength="80"></label><label>Phone number<input id="phone" type="tel" required maxlength="20"></label><h2>Bank details</h2><label>Bank name<input id="bankName" required maxlength="80"></label><label>Account number<input id="bankAccount" required inputmode="numeric" maxlength="34"></label><label>Account holder name<input id="bankHolder" required maxlength="80"></label><label>IFSC / SWIFT code<input id="bankIfsc" required maxlength="20" autocapitalize="characters"></label><label>Branch<input id="bankBranch" required maxlength="80"></label><label>Account type<select id="bankType"><option value="savings">Savings account</option><option value="current">Current account</option><option value="salary">Salary account</option></select></label>':'';
    render('<small>SWIFTX WALLET</small><h1>'+ (create?'Create your wallet':'Welcome back') +'</h1><p>'+(create?'Create your secure profile with your bank details.':'Sign in with your SwiftX account.')+'</p><form id="login">'+createFields+'<label>Email<input id="email" type="email" required autocomplete="email"></label><label>Password<input id="pass" type="password" required minlength="8" autocomplete="'+(create?'new-password':'current-password')+'"></label><div class="actions"><button>'+(create?'Create account':'Sign in')+'</button></div></form><button class="secondary" id="toggle">'+(create?'Already registered? Sign in':'New here? Create account')+'</button>');
    el('toggle').onclick=()=>auth(!create);
    el('login').onsubmit=async event=>{
        event.preventDefault();
        const email=el('email').value.trim().toLowerCase();
        const password=el('pass').value;
        try {
            if(create) {
                const fullName=el('fullName').value.trim(), phone=el('phone').value.trim();
                const bankAccount=el('bankAccount').value.trim(), bankIfsc=el('bankIfsc').value.trim().toUpperCase();
                if(!/^[A-Za-z0-9]{6,34}$/.test(bankAccount)||!/^[A-Z0-9-]{4,20}$/.test(bankIfsc)) throw Error('Enter a valid account number and IFSC/SWIFT code.');
                const result=await supa('/auth/v1/signup',{method:'POST',body:JSON.stringify({email,password,data:{full_name:fullName,phone,country_code:'IN'}})});
                supabaseSession=result;supabaseUser=result.user;
                if(!supabaseUser||!result.access_token) throw Error('Account created. Confirm your email, then use Sign in. Bank details will be requested again after confirmation.');
                await supa('/rest/v1/profiles?id=eq.'+encodeURIComponent(supabaseUser.id),{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({full_name:fullName,email,phone,bank_account_number:bankAccount,bank_holder_name:el('bankHolder').value.trim(),bank_name:el('bankName').value.trim(),bank_ifsc:bankIfsc,bank_branch:el('bankBranch').value.trim(),bank_account_type:el('bankType').value,bank_country:'IN'})});
                account=email;wallet=await loadRemoteAccount(supabaseUser.id);openGate();
            } else {
                const result=await supa('/auth/v1/token?grant_type=password',{method:'POST',body:JSON.stringify({email,password})});
                supabaseSession=result;supabaseUser=result.user;account=email;wallet=await loadRemoteAccount(supabaseUser.id);openGate();
            }
        } catch(error){el('error').textContent=error.message==='Failed to fetch'?'Unable to reach Supabase. Check the device internet connection and rebuild the app with INTERNET permission.':error.message;}
    };
}
function navigation(active) {
    const tabs = {Wallet:home, History:historyPage, Profile:profile};
    const nav = document.createElement('nav');
    nav.setAttribute('aria-label','Account navigation');
    for (const [label, open] of Object.entries(tabs)) {
        const button = document.createElement('button');
        button.innerHTML = '<span aria-hidden="true">'+({Wallet:'▣',History:'◷',Profile:'◎'})[label]+'</span>'+label;
        button.className = label === active ? '' : 'secondary';
        if (label === active) button.setAttribute('aria-current','page');
        button.onclick = () => open();
        nav.appendChild(button);
    }
    screen.appendChild(nav);
}
function home() {
    const currency = wallet.currency || 'USD';
    const total = currencies.reduce((sum,c)=>sum+wallet.balances[c]/rates[c],0);
    render('<h1>Wallet overview</h1><section class="card hero"><small>TOTAL DEMO BALANCE</small><div class="total">'+money(currency,total*rates[currency])+'</div>'+currency+' equivalent</section><div class="quick"><button id="deposit"><i>＋</i>Add money</button><button id="send"><i>↗</i>Send abroad</button><button id="exchange"><i>⇄</i>Exchange</button></div><h2>Wallet tools</h2><div class="tools"><button id="rates">Rate calculator ›</button><button id="repeat">Send again ›</button></div><h2>Current balances</h2><div class="balances">'+currencies.map(c=>'<div class="row line"><span><b>'+c+'</b> · '+names[c]+'</span>'+money(c,wallet.balances[c])+'</div>').join('')+'</div><div class="row"><h2>Recent activity</h2><button class="secondary" id="all">View all</button></div><div id="entries"></div>');
    navigation('Wallet');
    showEntries(wallet.history.slice(0,3),home);
    el('all').onclick=()=>historyPage();
    el('rates').onclick=calculator;
    el('repeat').onclick=recentRecipients;
    el('deposit').onclick=deposit;
    el('send').onclick=()=>transfer(true);
    el('exchange').onclick=()=>transfer(false);
}
function showEntries(entries,back) {
    const list = el('entries');
    list.innerHTML = entries.length ? '' : '<p>No matching transactions.</p>';
    for (const item of entries) {
        const button = document.createElement('button');
        button.className = 'entry';
        button.innerHTML = '<span><b>'+safe(item.title)+'</b><small>'+safe(new Date(item.time).toLocaleDateString())+'</small></span><b>'+(item.kind==='deposit'?'+':'−')+''+money(item.from,item.amount)+' ›</b>';
        button.onclick = () => receipt(item,back);
        list.appendChild(button);
    }
}
function receipt(item,back) {
    if(item.kind==='deposit') {
        render('<button id="back" class="secondary">← Back</button><h1>Deposit receipt</h1><section class="card"><small>COMPLETED · DEMO</small><div class="total">+'+money(item.from,item.amount)+'</div>Added to your '+item.from+' wallet</section><p>'+safe(new Date(item.time).toLocaleString())+'</p>');
        el('back').onclick=back;return;
    }
    const exchanged = item.title === 'Currency exchange';
    render('<button id="back" class="secondary">← Back</button><h1>Transaction details</h1><section class="card"><small>COMPLETED · DEMO</small><div class="total">'+money(item.from,item.amount)+'</div>'+safe(item.title)+'</section><p>Paid from: '+item.from+' wallet</p><p>'+(exchanged?'Added to your '+item.to+' wallet':'Recipient amount')+': '+money(item.to,item.received)+'</p><p>Fee: '+money(item.from,0)+'</p><p>'+safe(new Date(item.time).toLocaleString())+'</p>');
    el('back').onclick=back;
}
function historyPage(query='',type='All') {
    render('<h1>Transaction history</h1><label>Search activity<input id="query" type="search" placeholder="Recipient or currency"></label><label>Transaction type<select id="type"><option>All</option><option>Deposits</option><option>Transfers</option><option>Exchanges</option></select></label><div id="entries"></div>');
    navigation('History');
    el('query').value=query;
    el('type').value=type;
    function refresh(){
        const q=el('query').value, filter=el('type').value;
        const matches=wallet.history.filter(t=>{
            const category=t.kind==='deposit'?'Deposits':t.title==='Currency exchange'?'Exchanges':'Transfers';
            return (filter==='All'||category===filter) && [t.title,t.from,t.to].join(' ').toLowerCase().includes(q.trim().toLowerCase());
        });
        showEntries(matches,()=>historyPage(q,filter));
    }
    el('query').oninput=refresh; el('type').onchange=refresh; refresh();
}
function profile() {
    render('<h1>My profile</h1><section class="card"><small>SESSION ACCOUNT · NOT STORED LOCALLY</small><h2>'+safe(wallet.displayName || 'Wallet holder')+'</h2>'+safe(account)+'</section><form id="prefs"><label>Display name<input id="displayName" maxlength="60"></label><label>Show total balance in<select id="currency">'+currencies.map(c=>'<option>'+c+'</option>').join('')+'</select></label><div class="actions"><button>Save changes</button><button type="button" class="secondary" id="logout">Sign out</button></div></form><p role="status" id="status"></p>');
    navigation('Profile');
    el('currency').closest('label').insertAdjacentHTML('beforebegin','<label>Bank name<input id="accountName" maxlength="80" placeholder="Bank name"></label><label>Account number<input id="bankAccountNumber" maxlength="34" inputmode="numeric" placeholder="Bank account number"></label><label>Account holder name<input id="accountHolder" maxlength="80" placeholder="Name on the bank account"></label><label>IFSC code<input id="ifsc" maxlength="20" autocapitalize="characters" placeholder="e.g. HDFC0001234"></label>');
    el('displayName').value=wallet.displayName || wallet.full_name || '';
    el('accountName').value=wallet.accountName || wallet.bank_name || '';
    el('bankAccountNumber').value=wallet.bankAccountNumber || wallet.bank_account_number || '';
    el('accountHolder').value=wallet.accountHolder || wallet.bank_holder_name || '';
    el('ifsc').value=wallet.ifsc || wallet.bank_ifsc || '';
    el('currency').value=wallet.currency || 'USD';
    el('prefs').onsubmit=e=>{
        e.preventDefault();
        const next={...wallet,displayName:el('displayName').value.trim()||wallet.full_name,accountName:el('accountName').value.trim(),bankAccountNumber:el('bankAccountNumber').value.trim(),accountHolder:el('accountHolder').value.trim(),ifsc:el('ifsc').value.trim().toUpperCase(),currency:el('currency').value};
        pinScreen('Authorize profile changes',async()=>{try{await supa('/rest/v1/profiles?id=eq.'+encodeURIComponent(supabaseUser.id),{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({full_name:next.displayName,bank_name:next.accountName,bank_account_number:next.bankAccountNumber,bank_holder_name:next.accountHolder,bank_ifsc:next.ifsc})});wallet=next;profile();el('status').textContent='Profile and bank details saved to Supabase.';}catch(error){el('error').textContent=error.message;}},profile);
    };
    el('logout').onclick=async()=>{try{if(supabaseSession) await supa('/auth/v1/logout',{method:'POST'});}finally{supabaseSession=null;supabaseUser=null;account=null;wallet=null;auth();}};
}
function transfer(send) {
    const options=currencies.map(c=>'<option>'+c+'</option>').join('');
    render('<button class="secondary" id="back">← Wallet</button><h1>'+(send?'Send abroad':'Exchange currencies')+'</h1><form id="transfer">'+(send?'<label>Recipient name<input id="recipient" required maxlength="80"></label>':'')+'<label>Pay from<select id="from">'+options+'</select></label><label>Amount<input type="number" inputmode="decimal" min=".01" step=".01" id="amount" required></label><label>Receive in<select id="to">'+options+'</select></label><p id="quote"></p><button>Review '+(send?'transfer':'exchange')+'</button></form>');
    el('to').value='INR';el('back').onclick=home;
    const form=el('transfer');
    if(send) el('recipient').closest('label').insertAdjacentHTML('afterend','<label>Account name<input id="paymentAccountName" required maxlength="80" placeholder="Bank account name"></label><label>Account holder name<input id="paymentAccountHolder" required maxlength="80" placeholder="Name on account"></label><label>IFSC code<input id="paymentIfsc" required maxlength="11" autocapitalize="characters" placeholder="e.g. HDFC0001234"></label>');
    function draft(){
        const from=el('from').value,to=el('to').value,amount=Math.round(Number(el('amount').value)*100);
        return {from,to,amount,received:Math.round(amount*rates[to]/rates[from]),recipientName:send?el('recipient').value.trim():'',recipientBank:send?{accountName:el('paymentAccountName').value.trim(),accountHolder:el('paymentAccountHolder').value.trim(),ifsc:el('paymentIfsc').value.trim().toUpperCase()}:{},title:send?'Sent to '+el('recipient').value.trim():'Currency exchange'};
    }
    function quote(){
        const t=draft();el('quote').textContent='Available: '+money(t.from,wallet.balances[t.from])+'. Demo rate: 1 '+t.from+' = '+(rates[t.to]/rates[t.from]).toFixed(4)+' '+t.to+'.';
    }
    form.oninput=quote;quote();
    form.onsubmit=e=>{
        e.preventDefault();const t=draft();
        if(t.from===t.to || t.amount>wallet.balances[t.from] || t.received<1 || (send&&!el('recipient').value.trim()) || (send&&!el('paymentAccountName').value.trim()) || (send&&!el('paymentAccountHolder').value.trim()) || (send&&!el('paymentIfsc').value.trim())){
            el('error').textContent='Check the recipient, choose different currencies, and enter an amount within your balance that converts to at least one cent.';return;
        }
        render('<h1>Review '+(send?'transfer':'exchange')+'</h1><section class="card"><small>'+safe(t.title)+'</small><p>You pay: '+money(t.from,t.amount)+'</p><div class="total">'+money(t.to,t.received)+'</div>'+(send?'Recipient gets':'Added to your wallet')+'</section><p>Fee: zero. Fixed demo rates; no real money moves.</p><div class="actions"><button class="secondary" id="cancel">Cancel</button><button id="confirm">Confirm</button></div>');
        el('cancel').onclick=home;
        el('confirm').onclick=()=>pinScreen('Authorize '+(send?'transfer':'exchange'),async()=>{
            const next=JSON.parse(JSON.stringify(wallet));
            next.balances[t.from]-=t.amount;if(!send) next.balances[t.to]+=t.received;
            next.history.unshift({...t,time:Date.now()});
            try {await saveRemoteTransfer(t,send);home();}
            catch(error) {wallet=next;el('error').textContent=error.message;}
        },home);
    };
}
function calculator() {
    const options=currencies.map(c=>'<option>'+c+'</option>').join('');
    render('<button class="secondary" id="back">← Wallet</button><h1>Rate calculator</h1><label>Amount<input id="value" type="number" min="0" step=".01" value="1"></label><div class="tools"><label>From<select id="source">'+options+'</select></label><label>To<select id="target">'+options+'</select></label></div><section class="card"><small>ESTIMATED VALUE</small><div class="total" id="result"></div>Fixed demo rates</section>');
    el('back').onclick=home;
    el('target').value='INR';
    function calculate(){
        const amount=el('value').valueAsNumber;
        const to=el('target').value;
        const cents=100*amount*rates[to]/rates[el('source').value];
        el('result').textContent=Number.isFinite(cents)&&amount>=0 ? money(to,cents) : '—';
    }
    for(const id of ['value','source','target']) el(id).oninput=calculate;
    calculate();
}
function recentRecipients(){
    render('<button class="secondary" id="back">← Wallet</button><h1>Send again</h1><div id="people"></div><button id="new">New recipient</button>');
    el('back').onclick=home;
    el('new').onclick=()=>transfer(true);
    const seen=new Set();
    for(const t of wallet.history){
        if(!t.title.startsWith('Sent to ')) continue;
        const name=t.title.slice(8);
        if(seen.has(name)) continue;
        seen.add(name);
        const button=document.createElement('button');
        button.className='entry';
        button.textContent=name+' · '+t.from+' → '+t.to;
        button.onclick=()=>{
            transfer(true);
            el('recipient').value=name;
            el('from').value=t.from;
            el('to').value=t.to;
            el('transfer').oninput();
            el('amount').focus();
        };
        el('people').appendChild(button);
    }
    if(!seen.size) el('people').textContent='People you send to will appear here.';
}
function deposit() {
    render('<button class="secondary" id="back">← Wallet</button><h1>Add demo money</h1><form id="fund"><label>Wallet currency<select id="currency">'+currencies.map(c=>'<option>'+c+'</option>').join('')+'</select></label><label>Deposit amount<input id="amount" type="number" inputmode="decimal" min=".01" max="1000000" step=".01" required></label><p>This adds practice funds only. No bank account is charged.</p><button>Add to wallet</button></form>');
    el('back').onclick=home;
    el('currency').value=wallet.currency || 'USD';
    el('currency').insertAdjacentHTML('afterend','<label>Payment method<select id="method"><option value="upi">UPI checkout</option><option value="card">Debit or credit card</option><option value="netbanking">Net banking</option></select></label>');
    const paymentFields=el('method').closest('label');
    const renderPaymentFields=()=>{
        el('paymentFields')?.remove();
        const method=el('method').value;
        const fields=method==='upi'?'<label>UPI ID<input id="upiId" required inputmode="email" placeholder="name@bank" pattern="[\\w.\\-]{2,}@[\\w.\\-]{2,}"></label>':method==='card'?'<label>Cardholder name<input id="cardName" required maxlength="80"></label><label>Debit card number<input id="cardNumber" required inputmode="numeric" autocomplete="cc-number" minlength="12" maxlength="19" placeholder="1234 5678 9012 3456"></label><div class="tools"><label>Expiry<input id="cardExpiry" required inputmode="numeric" placeholder="MM/YY" maxlength="5"></label><label>CVV<input id="cardCvv" required inputmode="numeric" type="password" minlength="3" maxlength="4" autocomplete="cc-csc"></label></div>':'<label>Select bank<input id="bankName" required maxlength="80" placeholder="Your bank name"></label><label>Net banking customer ID<input id="customerId" required maxlength="80"></label>';
        paymentFields.insertAdjacentHTML('afterend','<div id="paymentFields">'+fields+'</div>');
    };
    el('method').onchange=renderPaymentFields;
    renderPaymentFields();
    el('fund').onsubmit=e=>{
        e.preventDefault();
        const from=el('currency').value;
        const method=el('method').value;
        const amount=Math.round(Number(el('amount').value)*100);
        if(!Number.isSafeInteger(amount)||amount<1||amount>100000000) return;
        const validMethod=method==='upi'?el('upiId').checkValidity():method==='card'?el('cardName').checkValidity()&&el('cardNumber').checkValidity()&&el('cardExpiry').checkValidity()&&el('cardCvv').checkValidity():el('bankName').checkValidity()&&el('customerId').checkValidity();
        if(!validMethod){el('error').textContent='Please enter valid payment details before continuing.';return;}
        const paymentLabel=method==='upi'?'UPI ID: '+safe(el('upiId').value.trim()):method==='card'?'Card ending in '+safe(el('cardNumber').value.replace(/\D/g,'').slice(-4)):'Bank: '+safe(el('bankName').value.trim());
        const item={kind:'deposit',title:'Wallet deposit',from,amount,time:Date.now()};
        const next={...wallet,balances:{...wallet.balances,[from]:wallet.balances[from]+amount},history:[item,...wallet.history]};
        render('<button class="secondary" id="back">Back</button><h1>Secure checkout</h1><section class="card"><small>PAYMENT REVIEW · '+safe(method.toUpperCase())+'</small><div class="total">'+money(from,amount)+'</div><p>Add to your '+from+' SwiftX wallet</p></section><p>'+paymentLabel+'</p><p>Payment gateway: Razorpay-style checkout preview. No real charge is made in demo mode.</p><div class="actions"><button class="secondary" id="cancel">Cancel</button><button id="confirm">Authorize payment</button></div>');
        el('back').onclick=home;el('cancel').onclick=home;
        el('confirm').onclick=()=>pinScreen('Authorize deposit',async()=>{
            try{
                const table=from==='USD'?'wallets_usd':'wallets_inr';
                const pending=await supa('/rest/v1/deposits',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify({user_id:supabaseUser.id,amount:amount/100,currency:from,method,status:'pending'})});
                const rows=await supa('/rest/v1/'+table+'?user_id=eq.'+encodeURIComponent(supabaseUser.id)+'&select=balance');
                if(!rows?.[0]) throw Error('Wallet row was not created for this account.');
                await supa('/rest/v1/'+table+'?user_id=eq.'+encodeURIComponent(supabaseUser.id),{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({balance:Number(rows[0].balance)+amount/100})});
                if(pending?.[0]?.id) await supa('/rest/v1/deposits?id=eq.'+encodeURIComponent(pending[0].id),{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:'completed'})});
                wallet=await loadRemoteAccount(supabaseUser.id);receipt({...item,time:Date.now()},home);
            }catch(error){el('error').textContent=error.message;}
        },home);
    };
}
function walletBack() {
    if(locked) return false;
    if(el('pinForm')){el('leave').click();return true;}
    const back=el('back') || el('cancel');
    if(back){back.click();return true;}
    if(account && !el('send')){home();return true;}
    return false;
}
let locked=false;
let bioRequest=0;
function openGate(){
    locked=true;
    pinScreen(wallet.pin?'Unlock wallet':'Set up your wallet PIN',()=>{locked=false;home();});
}
async function pinHash(pin,salt){
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(pin),'PBKDF2',false,['deriveBits']);
    const bits=await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',iterations:200000,salt:new Uint8Array(salt)},key,256);
    return Array.from(new Uint8Array(bits)).join('.');
}
function pinScreen(title,success,cancel){
    const setup=!wallet.pin;
    const field=' type="password" inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" autocomplete="off" required';
    const optIn=setup && window.DeviceLock?.available() ? '<label><input style="width:auto" type="checkbox" id="allowFingerprint"> Allow fingerprints enrolled on this phone to unlock this wallet</label>' : '';
    render('<h1>'+title+'</h1><form id="pinForm"><label>6-digit wallet PIN<input id="code"'+field+'></label>'+optIn+'<button>'+(setup?'Save PIN':'Continue')+'</button></form><div class="actions"><button class="secondary" id="leave">'+(cancel?'Cancel':'Sign out')+'</button></div>');
    const form=el('pinForm');
    el('leave').onclick=()=>{
        if(cancel){cancel();return;}
        locked=false;account=null;wallet=null;auth();
    };
    if(locked && wallet.fingerprintEnabled && !setup && window.DeviceLock?.available()){
        const button=document.createElement('button');
        button.textContent='Unlock with fingerprint';
        form.after(button);
        button.onclick=()=>{bioRequest++;button.dataset.request=String(bioRequest);button.id='fingerUnlock';DeviceLock.authenticate(bioRequest);};
    }
    form.onsubmit=async e=>{
        e.preventDefault();
        const submit=form.querySelector('button');
        if(submit.disabled)return;
        submit.disabled=true;
        try{
            if((wallet.retryAfter || 0)>Date.now())throw Error('Too many attempts. Try again in a minute.');
            const salt=setup?Array.from(crypto.getRandomValues(new Uint8Array(16))):wallet.pin.salt;
            const hash=await pinHash(el('code').value,salt);
            if(!form.isConnected)return;
            const valid=setup || wallet.pin.hash===hash;
            const failures=valid?0:(wallet.failures||0)+1;
            const next={...wallet,failures:failures%5,retryAfter:failures>=5?Date.now()+60000:0};
            if(setup){
                next.pin={salt,hash};next.fingerprintEnabled=Boolean(el('allowFingerprint')?.checked);
                if(!supabaseUser) throw Error('Sign in before setting your SwiftX PIN.');
                await supa('/rest/v1/profiles?id=eq.'+encodeURIComponent(supabaseUser.id),{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({pin_hash:hash,pin_salt:JSON.stringify(salt)})});
            }
            wallet=next;
            if(!valid)throw Error('Incorrect PIN.');
            success();
        } catch(err){if(form.isConnected)el('error').textContent=err.message;}
        finally{submit.disabled=false;}
    };
}
function biometricResult(request,ok){
    if(!locked || el('fingerUnlock')?.dataset.request!==String(request))return;
    if(ok){locked=false;home();}else el('error').textContent='Fingerprint unavailable or cancelled. Use your wallet PIN.';
}
function relock(){
    if(wallet?.pin)openGate();
}
account=null;
wallet=null;
auth();
