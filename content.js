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
            title:link.querySelector('[class*="main-title"],[class*="row1-wrap-title"]')?.innerText.trim()||imgElement?.alt||'',
            listingText:link.innerText.trim(),
            price:link.querySelector('[class*="price-wrap"]')?.innerText.replace(/\s/g,'')||null,
            wantCount:link.innerText.match(/([\d.]+万?)人想要/)?.[1]||null,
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
async function fetchProductDetail(url, related) {
	try {
		console.log('开始获取商品详情:', url);

		const response = await new Promise((resolve, reject) => {
			chrome.runtime.sendMessage({
				action: 'fetchDetail',
        related,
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

async function* scanPages(limit, savedPage, delayMs) {
  let previous;
  for (let page = 1; page <= limit; page++) {
    sendProgress(page, limit, page <= savedPage ? '定位目标页' : '采集商品链接');
    if (page>1) await Media.wait(delayMs);
    const links = await collectCurrentPageLinks();
    const signature = links.map(link => Collection.productId(link.url)).join(',');
    if (!signature) throw Error('没有找到商品，请在搜索标签页检查登录状态和搜索结果');
    if (signature === previous) throw Error('页面没有更新，请检查后恢复');
    previous = signature;
    if (page > savedPage) yield {page, links};
    if (page < limit && !await goToNextPage()) {
      if (page <= savedPage) throw Error('未到达起始页或断点，请检查页码范围');
      break;
    }
  }
}

// Share uploads across concurrent detail workers, covers and gallery images.
function createUploader(ticket) {
  const attempted = new Set();
  let queue = Promise.resolve(), failed = 0, stop;
  async function upload(scope) {
    const assets = Insights.plan(scope).filter(asset => {
      if (attempted.has(asset.url)) return false;
      attempted.add(asset.url);
      return true;
    });
    for (const [i,asset] of assets.entries()) {
      sendProgress(i+1,assets.length,'上传 PicUI 图片');
      const ref=Collection.imageRef(scope.batchId,asset.url);
      if ((await chrome.storage.local.get(ref))[ref]?.url) continue;
      try {
        if (stop) throw Error(stop);
        const response=await chrome.runtime.sendMessage({action:'uploadPic',asset,batchId:scope.batchId,ticket});
        if (response?.stop) stop=response.error;
        if (!response?.ok) throw Error(response?.error||'图床未响应');
      } catch(e) {
        failed++;
        await chrome.storage.local.set({[ref]:{error:e.message}});
      }
    }
    return 'PicUI 已上传 '+(attempted.size-failed)+' 张，失败 '+failed+' 张'+(stop?'，'+stop:'');
  }
  return scope => {
    queue = queue.then(()=>upload(scope));
    return queue;
  };
}

async function execute(request) {
  await __verifyNotice();
  return navigator.locks.request(Collection.key(request), {ifAvailable: true}, async lock => {
    if (!lock) throw Error('该任务正在运行');
    let sent=0, failed=0;
    const uploadImages = request.uploadTicket && createUploader(request.uploadTicket);
    async function pushProduct(batchId,productId,related,row) {
      if (uploadImages) await uploadImages({batchId,products:[row]});
      try {
        const reply=await chrome.runtime.sendMessage({action:'deliver',token:request.token,batchId,productId,related});
        if (!reply?.status) throw Error(reply?.error || '未收到响应');
        sent++;
      } catch { failed++; }
      sendProgress(sent,sent+failed,'已处理回传 '+sent+' 件，失败 '+failed+' 件');
    }
    let result = await Collection.run(request, {
      onProduct:request.remote ? async (batchId,id,related,row)=>{
        const {recommendations,...product}=row;
        if(recommendations)product.recommendedIds=recommendations.map(p=>p.id);
        // The worker replays missed rows from extension storage before completion.
        await chrome.runtime.sendMessage({action:'remotePart',batchId,product}).catch(()=>{});
      } : request.token ? pushProduct : null,
      store: chrome.storage.local, reviews: (...args)=>Seller.reviews(...args,request.feeds),
      scan: request.seller ? (limit, saved, ms) => Seller.scan(request.seller, limit, saved, sendProgress, ms) : scanPages, detail: fetchProductDetail, progress: sendProgress
    });
    if(request.remote)return {success:true,batchId:result.batchId};
    const outputs = [];
    if (request.uploadTicket) {
      outputs.push(await uploadImages(result));
      result=await Collection.read(chrome.storage.local,request);
    }
    if (request.token) {
      let message='已处理回传 '+sent+' 件，失败 '+failed+' 件'+(failed?'，可手动重发整批':'');
      try {
        const reply = await chrome.runtime.sendMessage({
          action: 'deliver', token: request.token, batchId: result.batchId
        });
        if (!reply?.status) throw Error(reply?.error || '未收到响应');
        message=reply.status===202?'结果已保存，工作台确认后自动移出待传队列':message+'，汇总 HTTP '+reply.status;
      } catch (e) { message+='，汇总发送失败，可手动重发：'+e.message; }
      outputs.push(message);
      await chrome.storage.local.set({['receipt:' + Collection.key(request)]: {batchId: result.batchId, message}});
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
  execute(request).finally(async()=>{
    if(request.uploadTicket) await chrome.runtime.sendMessage({action:'closeUpload',ticket:request.uploadTicket}).catch(()=>{});
  }).then(respond, e => respond({success: false, error: e.message}));
  return true;
});
