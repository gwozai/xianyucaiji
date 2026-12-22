/**
 * 采集当前页面的商品链接
 * @returns {Promise<Array>} 商品链接数组
 */
async function collectCurrentPageLinks() {
	const selectors = [
		'.search-container--eigqxPi6 .feeds-list-container--UkIMBPNk > a',
		'.feeds-list-container--UkIMBPNk > a',
		'div[class*="search-container"] div[class*="feeds-list-container"] > a',
		'div[class*="feeds-list-container"] > a',
		'a[href*="item"]',
		'a[href*="detail"]'
	];

	// 等待页面加载并滚动
	await new Promise(resolve => setTimeout(resolve, 1500));
	window.scrollTo(0, document.body.scrollHeight / 2);
	await new Promise(resolve => setTimeout(resolve, 1000));

	// 采集当前页面的链接和封面
	for (const selector of selectors) {
		const elements = document.querySelectorAll(selector);
		if (elements.length > 0) {
			const items = Array.from(elements)
				.map(link => {
					// 提取封面图片
					let coverImage = '';
					const imgElement = link.querySelector('img');
					if (imgElement) {
						// 优先获取 data-src 或 src 属性
						coverImage = imgElement.dataset.src || imgElement.src || '';
					}

					return {
						url: link.href,
						coverImage: coverImage
					};
				})
                .filter(item => item.url && Collection.productId(item.url));
            if (items.length) return items;
		}
	}

	return [];
}

/**
 * 跳转到下一页
 * @returns {Promise<boolean>} 是否成功跳转
 */
async function goToNextPage() {
	try {
		// 滚动到底部以确保分页器加载
		window.scrollTo(0, document.body.scrollHeight);
		await new Promise(resolve => setTimeout(resolve, 1500));

		// 闲鱼的分页按钮选择器
		const nextPageSelectors = [
			'.search-footer-page-container--e02TuanR .search-pagination-pageitem-container--adfiUKZP > button:last-child',
			'button[class*="next"]',
			'button[class*="pagination"][class*="next"]',
			'button.next-btn',
			'button[aria-label="下一页"]'
		];

		// 尝试所有可能的选择器
		for (const selector of nextPageSelectors) {
			const nextButton = document.querySelector(selector);
			if (nextButton) {
				console.log('找到下一页按钮:', {
					text: nextButton.textContent,
					disabled: nextButton.disabled,
					className: nextButton.className
				});

				if (!nextButton.disabled) {
					nextButton.click();
					console.log('已点击下一页按钮');

					// 等待页面加载
					await new Promise(resolve => setTimeout(resolve, 2000));

					// 滚动回顶部
					window.scrollTo(0, 0);
					await new Promise(resolve => setTimeout(resolve, 1000));

					return true;
				} else {
					console.log('下一页按钮已禁用');
				}
			}
		}

		console.log('未找到可用的下一页按钮');
		return false;
	} catch (error) {
		console.error('翻页失败:', error);
		return false;
	}
}

/**
 * 在新标签页中采集商品详情
 * @param {string} url - 商品链接
 * @returns {Promise<Object>} 商品详情
 */
async function fetchProductDetail(url) {
	try {
		console.log('开始获取商品详情:', url);

		const response = await new Promise((resolve, reject) => {
			chrome.runtime.sendMessage({
				action: 'fetchDetail',
				url: url
			}, (response) => {
				if (chrome.runtime.lastError) {
					reject(new Error(chrome.runtime.lastError.message));
				} else {
					resolve(response);
				}
			});
		});

		console.log('获取到详情响应:', response);

		if (!response) {
			throw new Error('未收到响应');
		}

		if (response.success) {
			const details = response.details;
			const allEmpty = Object.values(details).every(value => !value);

			return {
				url,
				...details,
				status: allEmpty ? 'failed' : 'success'
			};
		} else {
			throw new Error(response.error || '获取详情失败');
		}
	} catch (error) {
		console.error(`采集商品详情失败 ${url}:`, error);
		return {
			url,
			location: '',
			wantCount: '',
			viewCount: '',
			price: '',
			shopName: '',
			description: '',
			status: 'failed',
			error: error.message
		};
	}
}

/**
 * 发送进度
 */
function sendProgress(current, total, status) {
	chrome.runtime.sendMessage({
		action: 'progress',
		current,
		total,
		status
	}).catch(() => {});
}
const __OSS_TOKEN = "OSS-NOTICE-3E5F8A7C-2025-09";
/**
 * 强制开源告知校验：校验 manifest 与 NOTICE.txt
 * 不通过将抛错，阻断采集流程
 */
async function __verifyNotice() {
	const mf = chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest() : null;
	if (!mf || mf.x_oss_notice !== __OSS_TOKEN) {
		throw new Error("OSS Notice missing or changed");
	}
	try {
		const res = await fetch(chrome.runtime.getURL("NOTICE.txt"));
		const txt = await res.text();
		if (!txt || !txt.includes(__OSS_TOKEN)) {
			throw new Error("OSS Notice mismatch");
		}
	} catch (_) {
		throw new Error("OSS Notice check failed");
	}
}

/**
 * 模拟人类行为的延迟函数
 * @returns {Promise<void>}
 */
async function humanDelay() {
	const base = 1000; // 基础延迟1秒
	const random = Math.random() * 2000; // 随机增加0-2秒
	await new Promise(resolve => setTimeout(resolve, base + random));
}

/**
 * 模拟人类滚动行为
 */
async function humanScroll() {
	const height = document.documentElement.scrollHeight;
	const steps = Math.floor(5 + Math.random() * 5); // 5-10步随机滚动

	for (let i = 0; i < steps; i++) {
		const nextPos = Math.floor((i + 1) * height / steps);
		window.scrollTo({
			top: nextPos,
			behavior: 'smooth'
		});
		await humanDelay();
	}
}

/**
 * 生成随机的鼠标移动
 */
async function simulateMouseMovement() {
	const x = Math.floor(Math.random() * window.innerWidth);
	const y = Math.floor(Math.random() * window.innerHeight);

	const event = new MouseEvent('mousemove', {
		view: window,
		bubbles: true,
		cancelable: true,
		clientX: x,
		clientY: y
	});

	document.dispatchEvent(event);
	await humanDelay();
}

/**
 * 模拟用户浏览行为
 */
async function simulateBrowsing() {
	await humanScroll();
	await simulateMouseMovement();

	// 随机点击一些安全的元素
	const safeElements = document.querySelectorAll('img, span, div');
	if (safeElements.length > 0) {
		const randomElement = safeElements[Math.floor(Math.random() * safeElements.length)];
		randomElement.scrollIntoView({
			behavior: 'smooth'
		});
		await humanDelay();
	}
}


async function* scanPages(limit, savedPage) {
  let previous;
  for (let page = 1; page <= limit; page++) {
    sendProgress(page, limit, page <= savedPage ? '定位已保存的页码' : '采集商品链接');
    if (page > savedPage) await simulateBrowsing();
    const links = await collectCurrentPageLinks();
    const signature = links.map(link => Collection.productId(link.url)).join(',');
    if (!signature) throw Error('没有找到商品，请在搜索标签页检查登录状态和搜索结果');
    if (signature === previous) throw Error('页面没有更新，请检查后恢复');
    previous = signature;
    if (page > savedPage) yield {page, links};
    if (page < limit && !await goToNextPage()) {
      if (page <= savedPage) throw Error('未能定位到断点后的页面');
      break;
    }
  }
}

async function execute(request) {
  await __verifyNotice();
  return navigator.locks.request(Collection.key(request), {ifAvailable: true}, async lock => {
    if (!lock) throw Error('该任务正在运行');
    const result = await Collection.run(request, {
      store: chrome.storage.local, reviews: Seller.reviews,
      scan: request.seller ? (limit, saved) => Seller.scan(request.seller, limit, saved, sendProgress) : scanPages, detail: fetchProductDetail, progress: sendProgress
    });
    const outputs = [];
    if (request.token) {
      try {
        const reply = await chrome.runtime.sendMessage({
          action: 'deliver', token: request.token, batchId: result.batchId
        });
        if (!reply?.status) throw Error(reply?.error || '未收到响应');
        outputs.push('Webhook HTTP ' + reply.status);
      } catch (e) { outputs.push('发送失败，可手动重发：' + e.message); }
      await chrome.storage.local.set({['receipt:' + Collection.key(request)]: {batchId: result.batchId, message: outputs[0]}});
    }
    try {
      if (request.exportType === 'archive') await Collection.archive(result);
      else if (request.exportType === 'json') Collection.download(result);
      else if (request.exportType && request.exportType !== 'none')
        await exportData(result.products, result.keyword, result.collectDetail, request.exportType);
    } catch (e) { outputs.push('导出失败：' + e.message); }
    return {success: true, result, outputs};
  });
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (request.action === 'ping') respond({status: 'ok'});
  if (request.action !== 'collect') return false;
  execute(request).then(respond, e => respond({success: false, error: e.message}));
  return true;
});
